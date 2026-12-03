#!/usr/bin/env python3
"""Build the map data for the Chicago permit parking map.

Pulls open data from the Chicago Data Portal, turns the address-range permit
zone table into drawable street lines, and writes static GeoJSON/JSON files
that a web map (Leaflet, MapLibre) can load directly.

Usage:
    python build_data.py                 # writes to ./data
    python build_data.py --out some/dir  # writes elsewhere
    python build_data.py --cache .cache  # reuse downloads between runs

Standard library only. Python 3.9+.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

PORTAL = "https://data.cityofchicago.org"

DATASETS = {
    "permit_zones": "u9xt-hiju",      # address ranges, no geometry
    "centerlines": "pr57-gg9e",       # street segments with address ranges
    "winter_overnight": "mcad-r2g5",  # 3-7am ban, Dec 1 - Apr 1
    "snow_routes": "i6k4-giaj",       # 2-inch snow ban
    "sweeping_zones": "2r7q-emq3",    # 2026 season; the city issues a new ID each year
    "wards": "p293-wvbd",             # 2023- ward boundaries
    "downtown": "fe34-kcci",          # Central Business District boundary
}

SIDE_OFFSET_M = 6.0   # how far permit lines are pushed off the centerline, toward their side
PAGE = 20000
MONTHS = ["april", "may", "june", "july", "august", "september", "october", "november"]
SUFFIX_WORDS = {"N": "NORTH", "S": "SOUTH", "E": "EAST", "W": "WEST"}


# --------------------------------------------------------------------------
# Fetching
# --------------------------------------------------------------------------

def fetch_all(dataset_id: str, select: str | None = None, cache: Path | None = None) -> list[dict]:
    """Download every row of a Socrata dataset, paging until exhausted."""
    tag = f"-{abs(hash_text(select))}" if select else ""
    cache_file = cache / f"{dataset_id}{tag}.json" if cache else None
    if cache_file and cache_file.exists():
        return json.loads(cache_file.read_text())

    rows: list[dict] = []
    offset = 0
    while True:
        params = {"$limit": PAGE, "$offset": offset, "$order": ":id"}
        if select:
            params["$select"] = select
        url = f"{PORTAL}/resource/{dataset_id}.json?{urllib.parse.urlencode(params)}"
        page = _get_json(url)
        rows.extend(page)
        if len(page) < PAGE:
            break
        offset += PAGE

    if cache_file:
        cache.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(json.dumps(rows))
    return rows


def hash_text(text: str) -> int:
    """Small stable hash (Python's built-in hash() changes between runs)."""
    h = 0
    for ch in text:
        h = (h * 31 + ord(ch)) % 1_000_000_007
    return h


def fetch_updated_at(dataset_id: str) -> str | None:
    try:
        meta = _get_json(f"{PORTAL}/api/views/{dataset_id}.json")
        ts = meta.get("rowsUpdatedAt")
        return dt.datetime.fromtimestamp(ts, dt.timezone.utc).date().isoformat() if ts else None
    except Exception:
        return None


def _get_json(url: str, tries: int = 4):
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "chicago-permit-parking-map/1.0"})
            with urllib.request.urlopen(req, timeout=120) as resp:
                return json.load(resp)
        except Exception as exc:  # network hiccup or throttling: back off and retry
            last = exc
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last}")


# --------------------------------------------------------------------------
# Geometry helpers (lon/lat, short distances, so a local flat approximation is fine)
# --------------------------------------------------------------------------

M_PER_DEG_LAT = 111_320.0


def _m_per_deg_lon(lat: float) -> float:
    return M_PER_DEG_LAT * math.cos(math.radians(lat))


def line_length_m(line: list[list[float]]) -> float:
    return sum(_dist_m(a, b) for a, b in zip(line, line[1:]))


def _dist_m(a, b) -> float:
    kx = _m_per_deg_lon((a[1] + b[1]) / 2)
    return math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * M_PER_DEG_LAT)


def clip_line(line: list[list[float]], f0: float, f1: float) -> list[list[float]]:
    """Return the part of a line between fractions f0 and f1 of its length."""
    f0, f1 = max(0.0, min(f0, f1)), min(1.0, max(f0, f1))
    total = line_length_m(line)
    if total == 0 or (f0 <= 0.0 and f1 >= 1.0):
        return line
    start, end = f0 * total, f1 * total
    out: list[list[float]] = []
    walked = 0.0
    for a, b in zip(line, line[1:]):
        seg = _dist_m(a, b)
        nxt = walked + seg
        if seg > 0 and nxt >= start and walked <= end:
            t0 = max(0.0, (start - walked) / seg)
            t1 = min(1.0, (end - walked) / seg)
            p0 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]
            p1 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]
            if not out:
                out.append(p0)
            if p1 != out[-1]:
                out.append(p1)
        walked = nxt
    return out if len(out) >= 2 else line


def offset_line(line: list[list[float]], meters: float) -> list[list[float]]:
    """Shift a line sideways. Positive = left of its direction, negative = right."""
    if len(line) < 2 or meters == 0:
        return line
    kx = _m_per_deg_lon(line[0][1])
    pts = [(p[0] * kx, p[1] * M_PER_DEG_LAT) for p in line]
    normals = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        d = math.hypot(x1 - x0, y1 - y0) or 1.0
        normals.append((-(y1 - y0) / d, (x1 - x0) / d))
    out = []
    for i, (x, y) in enumerate(pts):
        if i == 0:
            nx, ny = normals[0]
        elif i == len(pts) - 1:
            nx, ny = normals[-1]
        else:
            nx, ny = normals[i - 1][0] + normals[i][0], normals[i - 1][1] + normals[i][1]
            d = math.hypot(nx, ny) or 1.0
            nx, ny = nx / d, ny / d
        out.append([(x + nx * meters) / kx, (y + ny * meters) / M_PER_DEG_LAT])
    return out


def round_coords(obj, places: int = 6):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(obj[0], places), round(obj[1], places)]
        return [round_coords(o, places) for o in obj]
    return obj


def as_lines(geom: dict | None) -> list[list[list[float]]]:
    if not geom:
        return []
    if geom["type"] == "LineString":
        return [geom["coordinates"]]
    if geom["type"] == "MultiLineString":
        return list(geom["coordinates"])
    return []


# --------------------------------------------------------------------------
# Permit zones -> street lines
# --------------------------------------------------------------------------

def clean_name(name: str | None) -> str:
    """Upper-case and strip stray punctuation (the city data has a few typos)."""
    return re.sub(r"\s+", " ", re.sub(r"[^A-Z0-9 ]", "", (name or "").upper())).strip()


def to_int(value) -> int | None:
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def build_centerline_index(centerlines: list[dict]):
    """Index street sides by (direction, name, type) and by (direction, name)."""
    exact = defaultdict(list)
    loose = defaultdict(list)
    for seg_no, seg in enumerate(centerlines):
        lines = as_lines(seg.get("the_geom"))
        if not lines:
            continue
        line = [pt for part in lines for pt in part] if len(lines) > 1 else lines[0]
        pre = (seg.get("pre_dir") or "").strip().upper()
        name = clean_name(seg.get("street_nam"))
        typ = (seg.get("street_typ") or "").strip().upper()
        suf = (seg.get("suf_dir") or "").strip().upper()
        # "LINCOLN PARK" + suffix W is published in the permit table as "LINCOLN PARK WEST"
        names = {name}
        if suf in SUFFIX_WORDS:
            names.add(f"{name} {SUFFIX_WORDS[suf]}")
        for side in ("l", "r"):
            f, t = to_int(seg.get(f"{side}_f_add")), to_int(seg.get(f"{side}_t_add"))
            if f is None or t is None or (f == 0 and t == 0):
                continue
            display = " ".join(x for x in (pre, name, SUFFIX_WORDS.get(suf, ""), typ) if x)
            entry = {"from": f, "to": t, "side": side, "line": line, "type": typ,
                     "key": (seg_no, side), "street": display,
                     "class": (seg.get("class") or "").strip(),
                     "status": (seg.get("status") or "").strip().upper(),
                     "tiered": (seg.get("tiered") or "").strip().upper() == "Y"}
            for n in names:
                exact[(pre, n, typ)].append(entry)
                loose[(pre, n)].append(entry)
    return exact, loose


# Street types that the city uses interchangeably for the same road ("LA SALLE ST" in the
# permit table is "LA SALLE DR" in the centerlines). PL, CT, LN and TER are left out on
# purpose: 37TH PL and 37TH ST are different, parallel streets.
INTERCHANGEABLE_TYPES = {"", "ST", "AVE", "BLVD", "PKWY", "DR", "RD"}
SNAP_MAX_GAP = 20  # largest hole in block numbering (in house numbers) we will bridge


def _span(c):
    return min(c["from"], c["to"]), max(c["from"], c["to"])


def _is_even(c):
    return (c["from"] if c["from"] else c["to"]) % 2 == 0


def _draw(c, lo, hi):
    """Geometry for the part of street side `c` between house numbers lo and hi."""
    f, t = c["from"], c["to"]
    s_lo, s_hi = _span(c)
    line = c["line"]
    if t != f and (lo > s_lo or hi < s_hi):
        # the permit covers only part of this block: cut the line by address position
        line = clip_line(line, (max(lo, s_lo) - f) / (t - f), (min(hi, s_hi) - f) / (t - f))
    return offset_line(line, (1.0 if c["side"] == "l" else -1.0) * SIDE_OFFSET_M)


def match_permit_row(row: dict, exact, loose, used: list | None = None):
    """Find the street sides a permit row covers.

    Returns (parts, how, reason_if_none). `how` records which rule matched:
      exact         same direction, name and type; numbered side overlaps the range
      street_type   same road published under a different street type
      nearest_block the range falls in a small hole in the block numbering; drawn at the
                    near end of the closest block
    """
    pre = (row.get("street_direction") or "").strip().upper()
    name = clean_name(row.get("street_name"))
    typ = (row.get("street_type") or "").strip().upper()
    lo, hi = to_int(row.get("address_range_low")), to_int(row.get("address_range_high"))
    if lo is None or hi is None or (lo <= 0 and hi <= 0):
        return [], None, "no usable address range in the city record"
    lo, hi = min(lo, hi), max(lo, hi)
    want_even = (row.get("odd_even") or "").strip().upper() == "E"

    same_name = loose.get((pre, name))
    if not same_name:
        return [], None, "street name not in the centerline data"
    same_type = exact.get((pre, name, typ), [])
    compatible = [c for c in same_name if c["type"] != typ
                  and typ in INTERCHANGEABLE_TYPES and c["type"] in INTERCHANGEABLE_TYPES]

    for how, cands in (("exact", same_type), ("street_type", compatible)):
        hits = [c for c in cands if _is_even(c) == want_even
                and _span(c)[0] <= hi and _span(c)[1] >= lo]
        if hits:
            if used is not None:
                used.extend(hits)
            return [_draw(c, lo, hi) for c in hits], how, None

    # No block is numbered for this range. If the nearest block on this side is only a
    # few house numbers away, the range belongs to that block's unnumbered end.
    best, best_gap = None, None
    for c in same_type or compatible:
        if _is_even(c) != want_even:
            continue
        s_lo, s_hi = _span(c)
        gap = max(s_lo - hi, lo - s_hi)
        if best_gap is None or gap < best_gap:
            best, best_gap = c, gap
    if best is not None and best_gap <= SNAP_MAX_GAP:
        s_lo, s_hi = _span(best)
        share = min(1.0, max(0.1, (hi - lo + 2) / (s_hi - s_lo + 2)))
        f, t = best["from"], best["to"]
        beyond_high_end = lo > s_hi
        at_to_end = beyond_high_end == (t >= f)
        frac = (1.0 - share, 1.0) if at_to_end else (0.0, share)
        line = clip_line(best["line"], *frac)
        if used is not None:
            used.append(best)
        sign = 1.0 if best["side"] == "l" else -1.0
        return [offset_line(line, sign * SIDE_OFFSET_M)], "nearest_block", None

    if not (same_type or compatible):
        return [], None, "only found under a different street type (e.g. PL vs ST), which is a different street"
    if best_gap is not None and best_gap <= 100:
        return [], None, "falls in a gap in the centerline block numbering (more than 20 house numbers wide)"
    return [], None, "centerline data has no block near these house numbers on this street"


def build_permit_layer(permit_rows: list[dict], exact, loose):
    """Returns (features, unmatched, lookup, taken, zones).

    `taken` maps a block side's key to "permit_required" or "buffer" for every block
    side a permit row touches, so the parking spots layer can leave those out.
    """
    features, unmatched, lookup = [], [], defaultdict(list)
    taken: dict = {}
    zones: dict = {}  # block side key -> permit zone number
    for row in permit_rows:
        if (row.get("status") or "").upper() != "ACTIVE":
            continue
        street = " ".join(
            p for p in [
                (row.get("street_direction") or "").strip().upper(),
                clean_name(row.get("street_name")),
                (row.get("street_type") or "").strip().upper(),
            ] if p
        )
        lo, hi = to_int(row.get("address_range_low")), to_int(row.get("address_range_high"))
        parity = (row.get("odd_even") or "").strip().upper()
        zone = (row.get("zone") or "").strip()
        used: list = []
        parts, how, reason = match_permit_row(row, exact, loose, used)
        side = "even" if parity == "E" else "odd"
        is_buffer = (row.get("buffer") or "").upper() == "Y"
        for c in used:
            if not is_buffer or c["key"] not in taken:
                taken[c["key"]] = "buffer" if is_buffer else "permit_required"
                zones[c["key"]] = zone
        # "permit_required": a zone permit is needed to park here during enforcement hours.
        # "buffer": anyone may park here; residents of the block may buy the zone's permit.
        kind = "buffer" if is_buffer else "permit_required"

        # every active row goes in the lookup, even if it could not be drawn
        lookup[street].append({
            "low": lo, "high": hi, "side": side, "zone": zone, "kind": kind,
            "drawn": bool(parts), "row_id": row.get("row_id"),
        })

        if not parts:
            unmatched.append({**{k: row.get(k, "") for k in (
                "row_id", "zone", "street_direction", "street_name", "street_type",
                "address_range_low", "address_range_high", "odd_even")}, "reason": reason})
            continue
        features.append({
            "type": "Feature",
            "properties": {
                "row_id": row.get("row_id"),
                "zone": zone,
                "street": street,
                "address_low": lo,
                "address_high": hi,
                "side": side,
                "kind": kind,
                "buffer": is_buffer,
                "label": (f"Buffer block for zone {zone}: no permit needed to park"
                          if is_buffer else f"Zone {zone}: permit required"),
                "match": how,
                "ward_low": to_int(row.get("ward_low")),
                "ward_high": to_int(row.get("ward_high")),
            },
            "geometry": {"type": "MultiLineString", "coordinates": round_coords(parts)},
        })
    for street in lookup:
        lookup[street].sort(key=lambda r: (r["low"] or 0, r["side"]))
    return features, unmatched, dict(sorted(lookup.items())), taken, zones


# --------------------------------------------------------------------------
# Pass-through layers
# --------------------------------------------------------------------------

def simple_layer(rows: list[dict], props, places: int = 6) -> list[dict]:
    feats = []
    for r in rows:
        geom = r.get("the_geom")
        if not geom:
            continue
        feats.append({
            "type": "Feature",
            "properties": props(r),
            "geometry": {"type": geom["type"], "coordinates": round_coords(geom["coordinates"], places)},
        })
    return feats


def restriction_props(r: dict) -> dict:
    return {
        "street": r.get("on_street"),
        "from": r.get("from_stree"),
        "to": r.get("to_street"),
        "restriction": r.get("restrict_t"),
    }


def sweeping_props(r: dict) -> dict:
    # each month holds a comma-separated list of day numbers, e.g. "13,14"
    schedule = {m: [int(d) for d in re.findall(r"\d+", r.get(m) or "")] for m in MONTHS}
    return {
        "ward": to_int(r.get("ward")),
        "section": to_int(r.get("section")),
        "ward_section": r.get("ward_section"),
        "schedule": {m: days for m, days in schedule.items() if days},
    }


def ward_props(r: dict) -> dict:
    return {"ward": to_int(r.get("ward"))}


# --------------------------------------------------------------------------
# Parking meters (not city open data; see README)
# --------------------------------------------------------------------------

METERS_SOURCE = Path(__file__).parent / "sources" / "chicago_parking_meters_2019-06-26.geojson"
METERS_SNAPSHOT = "2019-06-26"


def build_meter_layer(source: Path) -> list[dict]:
    """Pay boxes from a June 2019 snapshot of the meter operator's public map.

    One point per pay box. A pay box serves the metered spaces on its block, so the
    point marks a metered block rather than a single space.
    """
    raw = json.loads(source.read_text())
    feats = []
    for f in raw["features"]:
        p = f["properties"]
        if (p.get("status") or "").lower() != "active" or not f.get("geometry"):
            continue
        address = re.sub(r"\s+", " ", (p.get("address") or "").upper()).strip()
        m = re.match(r"^(\d+)\s+(.*)$", address)
        number = int(m.group(1)) if m else None
        is_loading = "CLZ" in (p.get("type") or "").upper()
        spaces = to_int(p.get("spaces"))
        feats.append({
            "type": "Feature",
            "properties": {
                "meter_id": str(p.get("meter_id")),
                "kind": "loading_zone" if is_loading else "metered",
                "address": address,
                "street": m.group(2) if m else None,
                "number": number,
                "side": None if number is None else ("even" if number % 2 == 0 else "odd"),
                "spaces": spaces,
                "label": (f"Commercial loading zone, {address}" if is_loading
                          else f"Metered parking, about {spaces} spaces, {address}"),
                "as_of": METERS_SNAPSHOT,
            },
            "geometry": {"type": "Point", "coordinates": round_coords(f["geometry"]["coordinates"][:2])},
        })
    return feats


# --------------------------------------------------------------------------
# Parking spots: block sides with no permit zone or meter on record
# --------------------------------------------------------------------------

# Street classes in the centerline table that are ordinary streets. The table has no
# published key; these meanings are read off the data (1 = expressways, 5 = named alleys,
# other codes = ramps, rivers and similar).
SPOT_CLASSES = {"2": "arterial", "3": "collector", "4": "local"}
SPOT_MIN_LENGTH_M = 20.0     # shorter stubs have no room for a car
NEAR_RESTRICTION_M = 15.0    # a block this close to a winter/snow route line is on that route
METER_MAX_GAP = 40           # house numbers a meter address may sit outside a block's range
FLAG_WINTER, FLAG_SNOW, FLAG_BUFFER, FLAG_DOWNTOWN = 1, 2, 4, 8
STREET_TYPES = {"ST", "AVE", "BLVD", "PL", "CT", "DR", "RD", "PKWY", "TER", "LN", "WAY", "HWY", "PLZ"}


def point_at_fraction(line: list[list[float]], frac: float) -> list[float]:
    total = line_length_m(line)
    target, walked = total * frac, 0.0
    for a, b in zip(line, line[1:]):
        seg = _dist_m(a, b)
        if seg > 0 and walked + seg >= target:
            t = (target - walked) / seg
            return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
        walked += seg
    return list(line[-1])


def _point_segment_m(p, a, b) -> float:
    kx = _m_per_deg_lon(p[1])
    px, py = p[0] * kx, p[1] * M_PER_DEG_LAT
    ax, ay, bx, by = a[0] * kx, a[1] * M_PER_DEG_LAT, b[0] * kx, b[1] * M_PER_DEG_LAT
    dx, dy = bx - ax, by - ay
    d2 = dx * dx + dy * dy
    t = 0.0 if d2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / d2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


class LineGrid:
    """Answers "is this point within N metres of any of these lines?" quickly."""

    CELL = 0.003  # degrees, roughly 250-330 m

    def __init__(self, features: list[dict]):
        self.cells = defaultdict(list)
        for f in features:
            for line in as_lines(f.get("geometry")):
                for a, b in zip(line, line[1:]):
                    x0, x1 = sorted((a[0], b[0]))
                    y0, y1 = sorted((a[1], b[1]))
                    for cx in range(int(x0 // self.CELL), int(x1 // self.CELL) + 1):
                        for cy in range(int(y0 // self.CELL), int(y1 // self.CELL) + 1):
                            self.cells[(cx, cy)].append((a, b))

    def near(self, p, max_m: float) -> bool:
        cx, cy = int(p[0] // self.CELL), int(p[1] // self.CELL)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for a, b in self.cells.get((cx + dx, cy + dy), ()):
                    if _point_segment_m(p, a, b) <= max_m:
                        return True
        return False


class PolygonGrid:
    """Answers "which polygon contains this point?" (used for street sweeping sections)."""

    CELL = 0.01

    def __init__(self, features: list[dict], value):
        self.cells = defaultdict(list)
        for f in features:
            geom = f.get("geometry") or {}
            polys = geom.get("coordinates", [])
            if geom.get("type") == "Polygon":
                polys = [polys]
            for rings in polys:
                xs = [c[0] for c in rings[0]]
                ys = [c[1] for c in rings[0]]
                item = (min(xs), max(xs), min(ys), max(ys), rings, value(f))
                for cx in range(int(item[0] // self.CELL), int(item[1] // self.CELL) + 1):
                    for cy in range(int(item[2] // self.CELL), int(item[3] // self.CELL) + 1):
                        self.cells[(cx, cy)].append(item)

    @staticmethod
    def _inside(p, rings) -> bool:
        x, y, inside = p[0], p[1], False
        for ring in rings:  # crossing count over outer ring and holes together
            for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
                if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                    inside = not inside
        return inside

    def find(self, p):
        for x0, x1, y0, y1, rings, val in self.cells.get((int(p[0] // self.CELL), int(p[1] // self.CELL)), ()):
            if x0 <= p[0] <= x1 and y0 <= p[1] <= y1 and self._inside(p, rings):
                return val
        return None


def all_block_sides(loose) -> list[dict]:
    """Every numbered street side in the centerline index, once each."""
    seen, out = set(), []
    for entries in loose.values():
        for c in entries:
            if c["key"] not in seen:
                seen.add(c["key"])
                out.append(c)
    out.sort(key=lambda c: c["key"])
    return out


def metered_block_sides(meters: list[dict], exact, loose, sides: list[dict]):
    """Block sides that have a meter pay box (or commercial loading zone) on them.

    Matched by the pay box's street address; where that fails, by the nearest block
    side within 40 m of the pay box.
    """
    mid_grid = defaultdict(list)
    for c in sides:
        m = point_at_fraction(c["line"], 0.5)
        mid_grid[(int(m[0] // 0.002), int(m[1] // 0.002))].append((m, c))

    keys, by_address, by_distance, missed = {}, 0, 0, 0
    for f in meters:
        p = f["properties"]
        words = (p.get("street") or "").split()
        pre = words.pop(0) if words and words[0] in SUFFIX_WORDS else ""
        typ = words.pop() if len(words) > 1 and words[-1] in STREET_TYPES else ""
        name = clean_name(" ".join(words))
        number = p.get("number")
        cands = [c for c in (exact.get((pre, name, typ)) or loose.get((pre, name)) or [])
                 if number is not None and _is_even(c) == (number % 2 == 0)]
        hits = [c for c in cands if _span(c)[0] <= number <= _span(c)[1]]
        if not hits and cands:
            gap = lambda c: max(_span(c)[0] - number, number - _span(c)[1])
            best = min(cands, key=gap)
            if gap(best) <= METER_MAX_GAP:
                hits = [best]
        if hits:
            by_address += 1
        else:
            pt = f["geometry"]["coordinates"]
            gx, gy = int(pt[0] // 0.002), int(pt[1] // 0.002)
            near = [(_dist_m(pt, m), c) for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                    for m, c in mid_grid.get((gx + dx, gy + dy), ())]
            near = [n for n in near if n[0] <= 40.0]
            if near:
                hits = [min(near, key=lambda n: n[0])[1]]
                by_distance += 1
            else:
                missed += 1
        for c in hits:
            info = keys.setdefault(c["key"], {"spaces": 0, "loading_only": True})
            info["spaces"] += (p.get("spaces") or 0) / len(hits)
            if p.get("kind") != "loading_zone":
                info["loading_only"] = False
    return keys, {"by_address": by_address, "by_distance": by_distance, "unplaced": missed}


def build_spots(sides, taken, metered_keys, winter, snow, sweeping, downtown):
    """Compact table of block sides where no permit zone or meter is on record."""
    winter_grid, snow_grid = LineGrid(winter), LineGrid(snow)
    sweep_grid = PolygonGrid(sweeping, lambda f: f["properties"].get("ward_section"))
    downtown_grid = PolygonGrid(downtown, lambda f: True)
    streets: dict[str, int] = {}
    sections: dict[str, int] = {}
    rows = []
    kept = {}  # block side key -> flags, for the street-line layer
    skipped = Counter()
    for c in sides:
        if c["class"] not in SPOT_CLASSES or c["status"] != "N" or c["tiered"]:
            skipped["not an ordinary open street"] += 1
            continue
        if line_length_m(c["line"]) < SPOT_MIN_LENGTH_M:
            skipped["block too short"] += 1
            continue
        if taken.get(c["key"]) == "permit_required":
            skipped["permit required"] += 1
            continue
        if c["key"] in metered_keys:
            skipped["metered or loading zone"] += 1
            continue
        centre = point_at_fraction(c["line"], 0.5)
        sign = 1.0 if c["side"] == "l" else -1.0
        spot = point_at_fraction(offset_line(c["line"], sign * SIDE_OFFSET_M), 0.5)
        flags = 0
        if winter_grid.near(centre, NEAR_RESTRICTION_M):
            flags |= FLAG_WINTER
        if snow_grid.near(centre, NEAR_RESTRICTION_M):
            flags |= FLAG_SNOW
        if taken.get(c["key"]) == "buffer":
            flags |= FLAG_BUFFER
        if downtown_grid.find(centre):
            # almost all kerb space in the Central Business District is metered or no-parking
            flags |= FLAG_DOWNTOWN
        section = sweep_grid.find(centre)
        kept[c["key"]] = flags
        low, high = _span(c)
        rows.append([
            round(spot[1], 5), round(spot[0], 5),
            streets.setdefault(c["street"], len(streets)),
            low, high,
            0 if _is_even(c) else 1,
            int(c["class"]),
            flags,
            -1 if section is None else sections.setdefault(section, len(sections)),
        ])
    table = {
        "about": "Block sides with no residential permit zone or meter on record. Candidates, "
                 "not guarantees: signs, hydrants, driveways and loading zones are not in the data.",
        "fields": ["lat", "lng", "street", "low", "high", "side", "class", "flags", "sweep"],
        "side_values": ["even", "odd"],
        "class_values": {k: v for k, v in SPOT_CLASSES.items()},
        "flag_bits": {"winter_overnight_ban": FLAG_WINTER, "snow_route": FLAG_SNOW,
                      "buffer_block": FLAG_BUFFER, "downtown": FLAG_DOWNTOWN},
        "streets": list(streets),
        "sweep_sections": list(sections),
        "rows": rows,
    }
    return table, skipped, kept


def build_street_lines(sides, kept, metered, downtown):
    """Line layers for a map: streets with free candidate parking, and metered streets.

    Blocks are merged into one feature per street and set of attributes, so the files
    stay small. Where both sides of a block qualify the centerline is drawn; where only
    one side does, the line is shifted to that side.
    """
    downtown_grid = PolygonGrid(downtown, lambda f: True)
    by_segment = defaultdict(dict)
    for c in sides:
        by_segment[c["key"][0]][c["key"][1]] = c

    def collect(status_of):
        groups = defaultdict(lambda: {"lines": [], "blocks": 0, "spaces": 0.0})
        for seg in by_segment.values():
            status = {side: status_of(c) for side, c in seg.items()}
            status = {side: st for side, st in status.items() if st is not None}
            if not status:
                continue
            both = len(status) == 2 and len({st["attrs"] for st in status.values()}) == 1
            for side, st in status.items():
                c = seg[side]
                if both:
                    if side == "r":
                        continue  # one centerline stands for both sides
                    line, sides_label = c["line"], "both"
                else:
                    sign = 1.0 if side == "l" else -1.0
                    line = offset_line(c["line"], sign * SIDE_OFFSET_M)
                    sides_label = "even" if _is_even(c) else "odd"
                g = groups[(c["street"], sides_label, c["class"]) + st["attrs"]]
                g["lines"].append(round_coords(line, 5))
                g["blocks"] += 2 if both else 1
                g["spaces"] += sum(x.get("spaces", 0) for x in status.values()) if both else st.get("spaces", 0)
        return groups

    def free_status(c):
        if c["key"] not in kept:
            return None
        return {"attrs": (kept[c["key"]],)}

    def metered_status(c):
        info = metered.get(c["key"])
        if info is None or c["class"] not in SPOT_CLASSES or c["status"] != "N":
            return None
        flags = FLAG_DOWNTOWN if downtown_grid.find(point_at_fraction(c["line"], 0.5)) else 0
        return {"attrs": (flags, info["loading_only"]), "spaces": info["spaces"]}

    def side_text(label):
        return "both sides" if label == "both" else f"{label} side"

    free = []
    for (street, sides_label, cls, flags), g in sorted(collect(free_status).items()):
        confident = cls == "4" and not flags & FLAG_DOWNTOWN
        free.append({
            "type": "Feature",
            "properties": {
                "kind": "free",
                "street": street,
                "sides": sides_label,
                "street_class": SPOT_CLASSES[cls],
                "confidence": "higher" if confident else "lower",
                "winter_overnight_ban": bool(flags & FLAG_WINTER),
                "snow_route": bool(flags & FLAG_SNOW),
                "buffer_block": bool(flags & FLAG_BUFFER),
                "downtown": bool(flags & FLAG_DOWNTOWN),
                "block_sides": g["blocks"],
                "label": f"{street} ({side_text(sides_label)}): no permit zone or meter on record",
            },
            "geometry": {"type": "MultiLineString", "coordinates": g["lines"]},
        })
    paid = []
    for (street, sides_label, cls, flags, loading_only), g in sorted(collect(metered_status).items()):
        spaces = int(round(g["spaces"]))
        paid.append({
            "type": "Feature",
            "properties": {
                "kind": "loading_zone" if loading_only else "metered",
                "street": street,
                "sides": sides_label,
                "street_class": SPOT_CLASSES[cls],
                "downtown": bool(flags & FLAG_DOWNTOWN),
                "block_sides": g["blocks"],
                "spaces": spaces,
                "as_of": METERS_SNAPSHOT,
                "label": (f"{street} ({side_text(sides_label)}): commercial loading zone" if loading_only
                          else f"{street} ({side_text(sides_label)}): metered, about {spaces} spaces (2019)"),
            },
            "geometry": {"type": "MultiLineString", "coordinates": g["lines"]},
        })
    return free, paid


# --------------------------------------------------------------------------
# Street graph for routing (driving and walking)
# --------------------------------------------------------------------------

# Centerline classes kept in the graph. Meanings are read off the data (street names per
# class); the city publishes no key. 1 expressways, 2 arterials, 3 collectors, 4 local
# streets, 5 named alleys and courts, 7 lower-level streets (Lower Wacker), 9 ramps.
GRAPH_CLASSES = {"1", "2", "3", "4", "5", "7", "9"}
# dir_travel: F = one-way in the drawn direction, T = one-way against it, B = two-way.
ONEWAY_CODES = {"B": 0, "F": 1, "T": 2}


def simplify_line(line: list[list[float]], tolerance_m: float = 2.0) -> list[list[float]]:
    """Drop vertices that sit within `tolerance_m` of the simplified line (Douglas-Peucker)."""
    if len(line) <= 2:
        return line
    keep = [False] * len(line)
    keep[0] = keep[-1] = True
    stack = [(0, len(line) - 1)]
    while stack:
        a, b = stack.pop()
        worst, worst_d = None, tolerance_m
        for i in range(a + 1, b):
            d = _point_segment_m(line[i], line[a], line[b])
            if d > worst_d:
                worst, worst_d = i, d
        if worst is not None:
            keep[worst] = True
            stack += [(a, worst), (worst, b)]
    return [pt for pt, k in zip(line, keep) if k]


def build_graph(centerlines: list[dict]) -> dict:
    """Compact routable graph: nodes, edges with length/class/one-way/address ranges."""
    node_index: dict[str, int] = {}
    nodes: list[float] = []
    streets: dict[str, int] = {}
    edges: list[int] = []
    shapes: dict[str, list[float]] = {}

    def node(node_id: str, pt) -> int:
        if node_id not in node_index:
            node_index[node_id] = len(node_index)
            nodes.extend((round(pt[1], 5), round(pt[0], 5)))
        return node_index[node_id]

    count = 0
    for seg in centerlines:
        cls = (seg.get("class") or "").strip()
        lines = as_lines(seg.get("the_geom"))
        if (cls not in GRAPH_CLASSES or (seg.get("status") or "").strip().upper() != "N"
                or not lines or not seg.get("fnode_id") or not seg.get("tnode_id")):
            continue
        line = lines[0]
        meters = line_length_m(line)
        if meters <= 0:
            continue
        pre = (seg.get("pre_dir") or "").strip().upper()
        suf = (seg.get("suf_dir") or "").strip().upper()
        typ = (seg.get("street_typ") or "").strip().upper()
        name = " ".join(x for x in (pre, clean_name(seg.get("street_nam")), SUFFIX_WORDS.get(suf, ""), typ) if x)
        a, b = node(seg["fnode_id"], line[0]), node(seg["tnode_id"], line[-1])
        edges.extend((
            a, b, int(round(meters)), int(cls),
            ONEWAY_CODES.get((seg.get("dir_travel") or "B").strip().upper(), 0),
            streets.setdefault(name, len(streets)),
            to_int(seg.get("l_f_add")) or 0, to_int(seg.get("l_t_add")) or 0,
            to_int(seg.get("r_f_add")) or 0, to_int(seg.get("r_t_add")) or 0,
        ))
        inner = simplify_line(line)[1:-1]
        if inner:
            shapes[str(count)] = [v for pt in inner for v in (round(pt[1], 5), round(pt[0], 5))]
        count += 1
    return {
        "about": "Chicago street network for routing, built from the city's street centerlines.",
        "nodes": nodes,  # lat, lng pairs
        "edge_fields": ["from", "to", "meters", "class", "oneway", "street",
                        "left_from", "left_to", "right_from", "right_to"],
        "oneway_values": {"0": "two-way", "1": "from -> to only", "2": "to -> from only"},
        "class_values": {"1": "expressway", "2": "arterial", "3": "collector", "4": "local",
                         "5": "alley", "7": "lower level", "9": "ramp"},
        "edges": edges,    # flat, len(edge_fields) numbers per edge
        "shapes": shapes,  # edge index -> interior lat, lng pairs, for edges that bend
        "streets": list(streets),
    }


# --------------------------------------------------------------------------
# Curb tiles: every classified block side, cut into small area files
# --------------------------------------------------------------------------

CURB_TILE_DEG = 0.02  # tile size in degrees: about 2.2 km north-south, 1.7 km east-west


def build_curb_tiles(sides, taken, zones, kept, metered):
    """Block sides as free / metered / permit, grouped into tiles a map can load by area.

    free     in the parking spots table, on a local street outside downtown
    metered  has a pay box on record (2019 data) and no permit requirement
    permit   a residential permit is required
    Unmetered main streets and downtown blocks are left out: the data cannot tell whether
    parking is allowed there.
    """
    tiles = defaultdict(list)
    counts = Counter()
    for c in sides:
        if c["class"] not in SPOT_CLASSES or c["status"] != "N" or c["tiered"]:
            continue
        key = c["key"]
        flags = kept.get(key)
        if taken.get(key) == "permit_required":
            kind = "permit"
        elif key in metered and not metered[key]["loading_only"]:
            kind = "metered"
        elif flags is not None and c["class"] == "4" and not flags & FLAG_DOWNTOWN:
            kind = "free"
        else:
            continue
        sign = 1.0 if c["side"] == "l" else -1.0
        path = offset_line(simplify_line(c["line"]), sign * SIDE_OFFSET_M)
        centre, mid = point_at_fraction(c["line"], 0.5), point_at_fraction(path, 0.5)
        dx = (mid[0] - centre[0]) * _m_per_deg_lon(centre[1])
        dy = (mid[1] - centre[1]) * M_PER_DEG_LAT
        face = ("East" if dx > 0 else "West") if abs(dx) > abs(dy) else ("North" if dy > 0 else "South")
        low, high = _span(c)
        curb = {"id": f"{key[0]}{key[1].upper()}", "kind": kind, "street": c["street"],
                "low": low, "high": high, "face": face, "path": round_coords(path)}
        if kind == "permit":
            curb["zone"] = zones.get(key, "")
        if kind == "free":
            if flags & FLAG_BUFFER:
                curb["buffer"] = True
            if flags & FLAG_WINTER:
                curb["winter_overnight_ban"] = True
            if flags & FLAG_SNOW:
                curb["snow_route"] = True
        tiles[(int(mid[0] // CURB_TILE_DEG), int(mid[1] // CURB_TILE_DEG))].append(curb)
        counts[kind] += 1
    return tiles, counts


def write_curb_tiles(folder: Path, tiles) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.json"):
        old.unlink()
    for (tx, ty), curbs in tiles.items():
        (folder / f"{tx}_{ty}.json").write_text(json.dumps(curbs, separators=(",", ":")))
    index = {"tile_degrees": CURB_TILE_DEG,
             "about": "Tile x_y.json holds block sides whose midpoint has floor(lng / tile_degrees) = x "
                      "and floor(lat / tile_degrees) = y.",
             "tiles": sorted(f"{tx}_{ty}" for tx, ty in tiles)}
    (folder / "index.json").write_text(json.dumps(index, separators=(",", ":")))


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def write_geojson(path: Path, features: list[dict]) -> None:
    path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(Path(__file__).parent / "data"), help="output folder")
    ap.add_argument("--cache", default=None, help="folder to cache raw downloads in")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    cache = Path(args.cache) if args.cache else None

    print("Downloading permit zones...")
    permits = fetch_all(DATASETS["permit_zones"], cache=cache)
    print(f"  {len(permits)} rows")
    print("Downloading street centerlines (largest download, about a minute)...")
    centerlines = fetch_all(
        DATASETS["centerlines"],
        select="trans_id,fnode_id,tnode_id,pre_dir,street_nam,street_typ,suf_dir,"
               "l_f_add,l_t_add,r_f_add,r_t_add,class,status,tiered,dir_travel,the_geom",
        cache=cache,
    )
    print(f"  {len(centerlines)} segments")

    print("Joining permit zones to streets...")
    exact, loose = build_centerline_index(centerlines)
    features, unmatched, lookup, taken, zones = build_permit_layer(permits, exact, loose)
    active = len(features) + len(unmatched)
    rate = len(features) / active if active else 0
    print(f"  {len(features)} of {active} active rows drawn ({rate:.1%}); {len(unmatched)} unmatched")
    how_counts = Counter(f["properties"]["match"] for f in features)
    for how, n in how_counts.most_common():
        print(f"    {n:5d}  drawn by rule: {how}")
    for reason, n in Counter(u["reason"] for u in unmatched).most_common():
        print(f"    {n:5d}  not drawn: {reason}")

    write_geojson(out / "permit_zones.geojson", features)
    (out / "permit_lookup.json").write_text(json.dumps(lookup, separators=(",", ":")))
    with open(out / "unmatched_permit_rows.csv", "w", newline="") as fh:
        cols = ["row_id", "zone", "street_direction", "street_name", "street_type",
                "address_range_low", "address_range_high", "odd_even", "reason"]
        writer = csv.DictWriter(fh, fieldnames=cols)
        writer.writeheader()
        writer.writerows(unmatched)

    counts = {"permit_zones": len(features)}
    layers = {}
    for name, key, props, places in [
        ("winter_overnight", "winter_overnight", restriction_props, 6),
        ("snow_routes", "snow_routes", restriction_props, 6),
        ("street_sweeping", "sweeping_zones", sweeping_props, 5),
        ("wards", "wards", ward_props, 5),
    ]:
        print(f"Downloading {name}...")
        feats = simple_layer(fetch_all(DATASETS[key], cache=cache), props, places)
        write_geojson(out / f"{name}.geojson", feats)
        layers[name] = feats
        counts[name] = len(feats)
        print(f"  {len(feats)} features")

    meters = []
    if METERS_SOURCE.exists():
        meters = build_meter_layer(METERS_SOURCE)
        write_geojson(out / "meters.geojson", meters)
        counts["meters"] = len(meters)
        print(f"Meters: {len(meters)} active pay boxes from the {METERS_SNAPSHOT} snapshot")
    else:
        print(f"Meters: skipped, {METERS_SOURCE.name} not found in sources/")

    print("Building parking spots (about a minute)...")
    sides = all_block_sides(loose)
    metered_keys, meter_match = metered_block_sides(meters, exact, loose, sides)
    downtown = simple_layer(fetch_all(DATASETS["downtown"], cache=cache), lambda r: {}, 5)
    spots, skipped, kept = build_spots(sides, taken, metered_keys, layers["winter_overnight"],
                                       layers["snow_routes"], layers["street_sweeping"], downtown)
    free_streets, metered_streets = build_street_lines(sides, kept, metered_keys, downtown)
    write_geojson(out / "free_streets.geojson", free_streets)
    counts["free_streets"] = len(free_streets)
    if meters:
        write_geojson(out / "metered_streets.geojson", metered_streets)
        counts["metered_streets"] = len(metered_streets)
    print(f"  street lines: {len(free_streets)} free features, {len(metered_streets)} metered features")
    (out / "parking_spots.json").write_text(json.dumps(spots, separators=(",", ":")))
    schedule = {f["properties"]["ward_section"]: f["properties"]["schedule"]
                for f in layers["street_sweeping"] if f["properties"].get("ward_section")}
    (out / "sweeping_schedule.json").write_text(json.dumps(schedule, separators=(",", ":")))
    counts["parking_spots"] = len(spots["rows"])
    print(f"  {len(spots['rows'])} block sides kept of {len(sides)}")
    for why, n in skipped.most_common():
        print(f"    {n:6d}  left out: {why}")
    print(f"  meters placed: {meter_match}")

    tiles, tile_counts = build_curb_tiles(sides, taken, zones, kept, metered_keys)
    write_curb_tiles(out / "curbs", tiles)
    counts["curb_tiles"] = len(tiles)
    counts["curbs"] = dict(tile_counts)
    print(f"Curb tiles: {len(tiles)} files, {dict(tile_counts)}")

    graph = build_graph(centerlines)
    (out / "street_graph.json").write_text(json.dumps(graph, separators=(",", ":")))
    counts["graph_edges"] = len(graph["edges"]) // len(graph["edge_fields"])
    counts["graph_nodes"] = len(graph["nodes"]) // 2
    print(f"Street graph: {counts['graph_nodes']} nodes, {counts['graph_edges']} edges")

    metadata = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source": PORTAL,
        "datasets": {k: {"id": v, "source_updated": fetch_updated_at(v)} for k, v in DATASETS.items()},
        "feature_counts": counts,
        "meters": {
            "source": "https://github.com/stevevance/Chicago-Parking-Meters",
            "snapshot": METERS_SNAPSHOT,
            "note": "Third-party copy of the meter operator's public map; no rates or hours; not city open data",
        },
        "parking_spots": {
            "block_sides_considered": len(sides),
            "kept": len(spots["rows"]),
            "left_out": dict(skipped),
            "meters_placed": meter_match,
            "includes_meters": bool(meters),
        },
        "permit_join": {
            "active_rows": active,
            "drawn": len(features),
            "unmatched": len(unmatched),
            "match_rate": round(rate, 4),
            "drawn_by_rule": dict(how_counts),
            "side_offset_m": SIDE_OFFSET_M,
        },
    }
    (out / "metadata.json").write_text(json.dumps(metadata, indent=2))
    print(f"Done. Files written to {out}")

    if rate < 0.95:
        print("WARNING: match rate below 95%; a source dataset may have changed shape.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
