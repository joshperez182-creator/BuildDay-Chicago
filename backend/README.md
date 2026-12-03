# Backend: Chicago permit parking map data

A single Python script that pulls open data from the [Chicago Data Portal](https://data.cityofchicago.org), converts the city's address-range permit zone table into drawable street lines, and writes static files to `data/`. The map front end loads those files directly; there is no server to run.

## Quick start for front-end developers

You only need the files in `data/`. Nothing here has to be run.

**What each permit line means.** Every feature in `data/permit_zones.geojson` has a `kind`:

| `kind` | Meaning for a driver | Suggested style |
|---|---|---|
| `"permit_required"` | A permit for that `zone` is needed to park here during enforcement hours | Solid, strong colour |
| `"buffer"` | Anyone may park here. Residents of the block may buy the neighbouring zone's permit | Dashed or muted, or hide it |

Each feature also has a ready-made `label`, such as `"Zone 383: permit required"`, for popups.

**Draw the layer (Leaflet):**

```js
const zones = await fetch('backend/data/permit_zones.geojson').then(r => r.json());

L.geoJSON(zones, {
  style: f => f.properties.kind === 'buffer'
    ? { color: '#e39a1c', weight: 2, dashArray: '4 4' }
    : { color: '#c8324b', weight: 3 },
  onEachFeature: (f, layer) => layer.bindPopup(
    `${f.properties.label}<br>${f.properties.address_low}–${f.properties.address_high} ${f.properties.street} (${f.properties.side} side)`
  ),
}).addTo(map);
```

To show only where a permit is needed, add `filter: f => f.properties.kind === 'permit_required'`.

**Look up an address.** Include `permit-lookup.js` with a `<script>` tag (it adds `window.PermitLookup`), then:

```js
const lookup = await fetch('backend/data/permit_lookup.json').then(r => r.json());

const hit = PermitLookup.find(lookup, '1040 W Monroe St');
// { street: 'W MONROE ST', number: 1040, low: 1000, high: 1098, side: 'even',
//   zone: '2235', kind: 'permit_required', drawn: true, row_id: '15135' }
// null when the address is in no permit zone or buffer
```

It accepts loose input such as `"1040 west monroe street, Chicago, IL"` or `"1040 w monroe"`. `drawn` says whether the block has a line in `permit_zones.geojson`; match on `row_id` to find and zoom to it.

**Limits to design around.** The data has no enforcement hours, and a `null` lookup means "no residential permit zone", not "legal to park": meters, loading zones and other restrictions are not covered. See [Known limits](#known-limits).

## Run it

```
python build_data.py
```

Python 3.9 or newer, standard library only. It takes a minute or two (the street centerline download is the slow part). Add `--cache .cache` to reuse downloads between runs while developing. The script exits with an error if fewer than 95% of permit rows can be drawn, which signals that a source dataset has changed shape.

The `data/` folder in this repo is a build from 2 December 2026. Re-run the script to refresh it; the city updates permit zones daily.

## Output files

All coordinates are longitude/latitude (WGS84).

| File | Contents |
|---|---|
| `permit_zones.geojson` | One feature per active permit row, drawn on its side of the street |
| `permit_lookup.json` | Address search index for permit zones |
| `../permit-lookup.js` | Small helper that searches the index by typed address |
| `winter_overnight.geojson` | Streets with the 3–7 a.m. ban, 1 Dec to 1 Apr |
| `snow_routes.geojson` | Streets where parking is banned with 2+ inches of snow |
| `street_sweeping.geojson` | 2026 sweeping zones with scheduled days per month |
| `wards.geojson` | Ward boundaries (2023 onward) |
| `unmatched_permit_rows.csv` | Active permit rows that could not be drawn, with the reason |
| `metadata.json` | Build time, source dataset IDs and dates, feature counts, match rate |

### `permit_zones.geojson`

Geometry is a `MultiLineString`. Properties:

| Property | Example | Notes |
|---|---|---|
| `zone` | `"2235"` | Permit zone number, as on the street signs |
| `street` | `"W MONROE ST"` | |
| `address_low`, `address_high` | `1000`, `1098` | Address range the row covers |
| `side` | `"even"` | `"even"` or `"odd"` side of the street |
| `kind` | `"permit_required"` | `"permit_required"` or `"buffer"`; see the quick start above |
| `label` | `"Zone 2235: permit required"` | Ready-made text for popups |
| `buffer` | `false` | Same information as `kind`, as true/false |
| `ward_low`, `ward_high` | `25`, `25` | |
| `match` | `"exact"` | How the row was placed: `exact`, `street_type` or `nearest_block` (see below). The last two are less certain |
| `row_id` | `"15135"` | The city's record ID |

Lines are shifted 6 m off the street centerline toward their side, so the even and odd sides of a block show as two separate lines.

### `permit_lookup.json`

An object keyed by street name. Each value is a list of records sorted by address:

```json
{ "W MONROE ST": [
    { "low": 1000, "high": 1098, "side": "even", "zone": "2235", "kind": "permit_required", "drawn": true, "row_id": "15135" }
] }
```

An address matches a record when the house number is between `low` and `high` and its parity matches `side`. `permit-lookup.js` does this for you. The index includes every active row, including the few that could not be drawn (`drawn: false`).

### Other layers

`winter_overnight.geojson` and `snow_routes.geojson` have `street`, `from`, `to` and `restriction`. `street_sweeping.geojson` has `ward`, `section`, `ward_section` and `schedule`, an object such as `{"april": [1, 2], "may": [13, 14]}` listing the days of each month. `wards.geojson` has `ward`.

## How the permit join works

The permit table has no coordinates, only rows like "1000–1098 W Monroe St, even side, zone 2235". The street centerline table has one line per block with the address range on each side. The script matches the two on direction, street name and type, keeps the side whose house-number parity matches, and keeps blocks whose address range overlaps. Where a permit row covers only part of a block, the line is cut in proportion to the address numbers.

Two fallbacks recover rows the plain match misses:

- **`street_type`** (29 rows): the same road is published under a different type in the two tables, for example "N LA SALLE ST" in the permit table and "LA SALLE DR" in the centerlines. Only ST, AVE, BLVD, PKWY, DR and RD are treated as interchangeable. PL, CT, LN and TER are not, because 37TH PL and 37TH ST are different, parallel streets.
- **`nearest_block`** (22 rows): the permit range falls in a small hole in the block numbering (20 house numbers or fewer), for example a block recorded as 6701–6765 and a permit for 6767–6799. The row is drawn at the near end of the closest block.

In the 2 December 2026 build, 9,911 of 9,947 active rows were drawn (99.6%): 9,860 exact, 29 by street type and 22 by nearest block.

## Known limits

- **No enforcement hours.** The city's data does not say when a zone is enforced; that is only on the signs.
- **36 rows are not drawn**, listed with reasons in `unmatched_permit_rows.csv`. For 19 the centerline data has no block near those house numbers on that street; 10 fall in a numbering gap too wide to bridge safely; 6 have an address range of 0–0 in the city record; 1 street name ("OLD HARLEM") is not in the centerline data. Drawing these needs a second geometry source or a manual fix.
- **Positions within a block are estimates.** Cutting a block by address number assumes houses are evenly spaced.
- **Divided roads can be over-drawn.** Where several carriageways share a name (Lake Shore Drive is the main case), a permit row is drawn on each of them.
- **Street geometry dates from 2016.** Streets added or renamed since then will not match.
- **Winter ban and snow route data were last updated by the city in December 2021.**
- **Street sweeping is seasonal.** The city publishes a new dataset each spring; update the `sweeping_zones` ID in `build_data.py` when it does.
- **Not covered:** meters, loading zones, disabled-permit spaces and rush-hour tow zones. No open city data was found for these.

This map is a guide. The posted signs are the authority.

## Sources

| Layer | Dataset ID |
|---|---|
| Parking Permit Zones | `u9xt-hiju` |
| Street centerlines | `pr57-gg9e` |
| Winter Overnight Parking Restrictions | `mcad-r2g5` |
| Snow Route Parking Restrictions | `i6k4-giaj` |
| Street Sweeping Zones 2026 | `2r7q-emq3` |
| Ward boundaries (2023–) | `p293-wvbd` |

Each is at `https://data.cityofchicago.org/d/<ID>`.
