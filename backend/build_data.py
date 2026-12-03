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
    cache_file = cache / f"{dataset_id}.json" if cache else None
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
    for seg in centerlines:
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
            entry = {"from": f, "to": t, "side": side, "line": line, "type": typ,
                     "id": seg.get("trans_id")}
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


def match_permit_row(row: dict, exact, loose):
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
        sign = 1.0 if best["side"] == "l" else -1.0
        return [offset_line(line, sign * SIDE_OFFSET_M)], "nearest_block", None

    if not (same_type or compatible):
        return [], None, "only found under a different street type (e.g. PL vs ST), which is a different street"
    if best_gap is not None and best_gap <= 100:
        return [], None, "falls in a gap in the centerline block numbering (more than 20 house numbers wide)"
    return [], None, "centerline data has no block near these house numbers on this street"


def build_permit_layer(permit_rows: list[dict], centerlines: list[dict]):
    exact, loose = build_centerline_index(centerlines)
    features, unmatched, lookup = [], [], defaultdict(list)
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
        parts, how, reason = match_permit_row(row, exact, loose)
        side = "even" if parity == "E" else "odd"
        is_buffer = (row.get("buffer") or "").upper() == "Y"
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
    return features, unmatched, dict(sorted(lookup.items()))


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
        select="trans_id,pre_dir,street_nam,street_typ,suf_dir,l_f_add,l_t_add,r_f_add,r_t_add,the_geom",
        cache=cache,
    )
    print(f"  {len(centerlines)} segments")

    print("Joining permit zones to streets...")
    features, unmatched, lookup = build_permit_layer(permits, centerlines)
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
    for name, key, props, places in [
        ("winter_overnight", "winter_overnight", restriction_props, 6),
        ("snow_routes", "snow_routes", restriction_props, 6),
        ("street_sweeping", "sweeping_zones", sweeping_props, 5),
        ("wards", "wards", ward_props, 5),
    ]:
        print(f"Downloading {name}...")
        feats = simple_layer(fetch_all(DATASETS[key], cache=cache), props, places)
        write_geojson(out / f"{name}.geojson", feats)
        counts[name] = len(feats)
        print(f"  {len(feats)} features")

    metadata = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source": PORTAL,
        "datasets": {k: {"id": v, "source_updated": fetch_updated_at(v)} for k, v in DATASETS.items()},
        "feature_counts": counts,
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
