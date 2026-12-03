# Backend: Chicago permit parking map data

A single Python script that pulls open data from the [Chicago Data Portal](https://data.cityofchicago.org), converts the city's address-range permit zone table into drawable street lines, and writes static files to `data/`. The map front end loads those files directly; there is no server to run.

## Quick start for front-end developers

You only need the files in `data/` and the small JavaScript helpers beside them. Nothing here has to be built or run.

**The short way: one import.** `index.mjs` wraps everything. Data files download themselves the first time they are needed and are cached.

```js
import { planTrip, nearestSpots, findPermit } from './backend/index.mjs';

const trip = await planTrip('233 S Wacker Dr', '1060 W Addison St');
if (trip.ok) {
  trip.spot.name;       // "3600-3650 N Seminary Ave (even side)"
  trip.drive.distance;  // "7.0 mi"      trip.drive.minutes  // 17
  trip.drive.steps;     // [{ text: "Head north on S Wacker Dr for 750 ft", ... }, ...]
  trip.drive.coords;    // [[lat, lng], ...] to draw
  trip.walk;            // same shape, from the spot to the door
} else {
  showMessage(trip.message); // e.g. "Could not find the destination address."
}
```

| Function | Returns |
|---|---|
| `planTrip(from, to, options?)` | Drive to the spot with the shortest walk to `to`, then walk |
| `nearestSpots(where, options?)` | Candidate spots near an address or point, closest first |
| `route(from, to, 'drive' or 'walk')` | One route with turn-by-turn steps, or `null` |
| `geocode(address)` | `{ lat, lng, street, number }`, or `null` |
| `findPermit(address)` | The permit zone record for an address, or `null` |
| `curbsNear(where, radius?)` | Every free, metered and permit-only block side within `radius` metres, with lines to draw |
| `preload()` | Starts the downloads early, so the first search does not wait |
| `configure({ dataUrl })` | Tells it where the data folder is, if not next to `index.mjs` |

Every function is async. `from`, `to` and `where` take a Chicago street address or `{ lat, lng }`. TypeScript types for all of it are in `index.d.mts`.

- **Plain page, no bundler** (the root `index.html`): use `<script type="module">` and the import above. The data is found automatically next to `index.mjs`.
- **Vite app** (`web/`): import from `'../../backend/index.mjs'`, copy `backend/data` into `web/public/data`, and call `configure({ dataUrl: '/data/' })` once at start-up.

The first call downloads about 7 MB (street network plus spots) and takes around a second to prepare; after that a trip plans in well under a tenth of a second.

The rest of this section shows the lower-level pieces `index.mjs` is built from, for when you need more control.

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

**Draw free and metered streets as lines.** `data/free_streets.geojson` and `data/metered_streets.geojson` hold the same information as the spots and meters, as street lines ready to style:

```js
const [free, metered] = await Promise.all(['free_streets', 'metered_streets'].map(
  n => fetch(`backend/data/${n}.geojson`).then(r => r.json())));

L.geoJSON(free, {
  style: f => ({ color: f.properties.confidence === 'higher' ? '#1f8a4c' : '#9ccfb0', weight: 3 }),
  onEachFeature: (f, layer) => layer.bindPopup(f.properties.label),
}).addTo(map);
L.geoJSON(metered, { style: { color: '#1f6fb5', weight: 4 },
  onEachFeature: (f, layer) => layer.bindPopup(f.properties.label) }).addTo(map);
```

`free_streets.geojson` is 7.7 MB, so load it once and consider `L.canvas()` as the renderer.

**Find the nearest place to park.** `data/parking_spots.json` lists 81,916 block sides with no permit zone or meter on record. Include `parking-spots.js` (it adds `window.ParkingSpots`), then:

```js
const spots = ParkingSpots.decode(await fetch('backend/data/parking_spots.json').then(r => r.json()));
const sweeping = await fetch('backend/data/sweeping_schedule.json').then(r => r.json()); // optional

const best = ParkingSpots.nearest(spots, { lat: 41.9484, lng: -87.6553 }, { limit: 5, sweeping });
// [{ id: 's57172', name: '3601-3651 N Seminary Ave (odd side)', lat: 41.94..., lng: -87.65...,
//    meters: 119, walkMinutes: 2, streetClass: 'local', warnings: [] }, ...]
```

Each result has `id`, `name`, `lat` and `lng`, which is the shape the parking list in `index.html` already uses. `meters` is straight-line distance and `walkMinutes` is an estimate from it, not a routed walk. An empty list means nothing qualified within `maxMeters`.

| Option | Default | Effect |
|---|---|---|
| `limit` | `5` | How many spots to return |
| `maxMeters` | `800` | Straight-line search radius |
| `date` | now | When the car will be parked; drives the seasonal rules |
| `overnight` | `true` | In season (Dec 1 to Apr 1), skip winter overnight ban streets |
| `snow` | `false` | Skip snow routes (set when 2+ inches are on the ground) |
| `sweeping` | none | Pass the sweeping schedule to skip blocks being swept on `date` |
| `mainStreets` | `false` | Also offer arterials and collectors |
| `downtown` | `false` | Also offer blocks in the Central Business District |

Main streets and downtown are off by default because unmetered kerb space there is usually signed no-parking, which the data cannot see. Spots that are returned but carry a rule (snow route, buffer block and so on) list it in `warnings`.

A spot is a candidate, not a guarantee: one point per block side, with no knowledge of signs, hydrants, driveways or whether a space is actually empty.

**Plan a trip: drive, park, walk.** `route-planner.js` (adds `window.RoutePlanner`) takes a start and a destination, picks the candidate spot with the shortest walk to the destination, and returns driving directions to the spot and walking directions from it. It runs in the browser on `data/street_graph.json`; no routing or geocoding service is called.

```js
const graph = RoutePlanner.load(await fetch('backend/data/street_graph.json').then(r => r.json()));
const spots = ParkingSpots.decode(await fetch('backend/data/parking_spots.json').then(r => r.json()));

const trip = RoutePlanner.plan(graph, spots, '233 S Wacker Dr', '1060 W Addison St');
if (trip.ok) {
  trip.spot;    // the chosen block side, same shape as ParkingSpots.nearest results
  trip.drive;   // { meters, minutes, distance: '7.0 mi', coords: [[lat, lng], ...], steps: [{ text, meters, lat, lng }] }
  trip.walk;    // same shape, from the spot to the destination
  trip.alternatives; // other nearby spots with their walking distance
} else {
  trip.reason;  // 'from_not_found' | 'to_not_found' | 'no_spot' | 'no_route'
  trip.message; // sentence to show the user
}
```

`from` and `to` can be Chicago street addresses or `{ lat, lng }` points. The fifth argument takes every `ParkingSpots.nearest` option (date, `mainStreets`, `downtown`, `sweeping` and so on) plus `candidates`, the number of nearby spots compared by real walking distance (default 8). `coords` are `[lat, lng]`, ready for `L.polyline`; MapLibre and deck.gl want `[lng, lat]`, so swap them there.

The pieces are also usable alone: `RoutePlanner.geocode(graph, address)`, `RoutePlanner.route(graph, from, to, 'drive' | 'walk')` and `RoutePlanner.snap(graph, point, mode)`.

What it does and does not know: routes follow the city's street network and one-way directions, searched with A*. Drive times assume free-flowing traffic at a fixed speed per street class. There are no turn restrictions, closures or live traffic, addresses are located to within their block, and the route ends at the block, not on a particular side of it.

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
| `free_streets.geojson` | Streets with free candidate parking, as lines |
| `metered_streets.geojson` | Metered streets, as lines (June 2019 meter data) |
| `street_graph.json` | Street network for routing: nodes, edges, one-way flags and address ranges |
| `../index.mjs`, `../index.d.mts` | Single import for front ends (`planTrip` and friends), with TypeScript types |
| `../route-planner.js` | Trip planner: geocoding, A* driving and walking routes, turn-by-turn steps |
| `curbs/` | Every classified block side (free, metered, permit), cut into 202 small area files |
| `parking_spots.json` | Block sides with no permit zone or meter on record, as a compact table |
| `sweeping_schedule.json` | Street sweeping days by ward section, for use with the spots |
| `../parking-spots.js` | Helper that decodes the spots table and finds the nearest ones |
| `meters.geojson` | Parking meter pay boxes, June 2019 snapshot; not city open data, see below |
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

### `meters.geojson`

One point per active pay box (4,638, covering about 36,600 spaces). A pay box serves the metered spaces on its block, so treat a point as "this block side is metered", not as a single space. Properties: `kind` (`"metered"` or `"loading_zone"`), `address`, `street`, `number`, `side`, `spaces`, `label`, `meter_id` and `as_of`.

This layer is not from the city. It is built from `sources/chicago_parking_meters_2019-06-26.geojson`, a copy of the meter operator's public map saved by Steven Vance in June 2019 ([stevevance/Chicago-Parking-Meters](https://github.com/stevevance/Chicago-Parking-Meters)). That repository has no licence, the data is several years old, and it has no rates or hours. Meters have been added and removed since.

### `free_streets.geojson` and `metered_streets.geojson`

The candidate spots and the meters, turned into lines. Blocks are merged into one `MultiLineString` feature per street and set of attributes (3,751 free features covering 81,916 block sides; 896 metered features covering 4,085), so a popup describes a street, not a single block. Where both sides of a block qualify, the street centerline is drawn and `sides` is `"both"`; where only one side does, the line is shifted to that side and `sides` is `"even"` or `"odd"`.

Free street properties: `kind` (`"free"`), `street`, `sides`, `street_class` (`"local"`, `"collector"`, `"arterial"`), `confidence`, `winter_overnight_ban`, `snow_route`, `buffer_block`, `downtown`, `block_sides` and `label`. `confidence` is `"higher"` for local streets outside downtown and `"lower"` otherwise, because unmetered main streets and downtown blocks are often signed no-parking.

Metered street properties: `kind` (`"metered"` or `"loading_zone"`), `street`, `sides`, `street_class`, `downtown`, `block_sides`, `spaces`, `as_of` and `label`. A metered line means at least one pay box sits on that block side; the meters may cover only part of the block, which is common on side streets next to a commercial corridor. A block side can be both metered and in a permit zone.

### `street_graph.json`

The street centerlines as a routable graph: 35,461 nodes and 53,692 edges in 3.2 MB. `RoutePlanner.load()` reads it; the raw layout is:

- `nodes`: flat list of `lat, lng` pairs; a node's index is its position divided by 2.
- `edges`: flat list, 10 numbers per edge in the order given by `edge_fields`: `from` and `to` node indexes, `meters`, `class`, `oneway`, `street` (index into `streets`), then the address range on the left and right sides.
- `oneway`: 0 two-way, 1 travel from → to only, 2 travel to → from only.
- `class`: 1 expressway, 2 arterial, 3 collector, 4 local, 5 alley, 7 lower level, 9 ramp.
- `shapes`: for edges that bend, the interior points between the two nodes, keyed by edge index.

Driving uses classes 1, 2, 3, 4, 7 and 9 and obeys one-way flags. Walking uses classes 2, 3, 4 and 5 in either direction. Only open public streets are included.

### `curbs/`

The whole city's kerbs as free, metered or permit-only, split into tiles of 0.02 degrees (about 2 km) so a map can load just the area it shows. `curbs/index.json` lists the tiles; `curbs/<x>_<y>.json` holds the block sides whose midpoint falls in that tile, each with `id`, `kind`, `street`, `low`, `high`, `face` (North, South, East or West side of the street), `path` (`[lng, lat]` points) and, where relevant, `zone`, `buffer`, `winter_overnight_ban` and `snow_route`. `curbsNear()` in `index.mjs` picks and loads the right tiles.

73,782 block sides are included: 59,598 free, 10,751 permit and 3,433 metered. "Free" here is the higher-confidence set only (local streets outside downtown). Unmetered main streets and downtown blocks are left out, because the data cannot tell whether parking is allowed there. A block with both a permit requirement and a meter is listed as permit.

### `parking_spots.json`

A compact table rather than GeoJSON, to keep 81,916 rows at 3.7 MB. `ParkingSpots.decode()` turns it into objects; the raw layout is:

```json
{ "fields": ["lat", "lng", "street", "low", "high", "side", "class", "flags", "sweep"],
  "streets": ["S YALE AVE", "..."], "sweep_sections": ["2009", "..."],
  "rows": [[41.78051, -87.63193, 0, 6228, 6248, 0, 4, 0, 0]] }
```

`street` and `sweep` are indexes into `streets` and `sweep_sections` (`-1` for no section). `side` is 0 for even, 1 for odd. `class` is 2 arterial, 3 collector, 4 local. `flags` is a sum of 1 winter overnight ban, 2 snow route, 4 permit buffer block, 8 downtown.

How a block side gets in: it is an ordinary open street (class 2 to 4, not private, vacated, under construction or multi-level), at least 20 m long, no permit-required row touches it, and no meter pay box or commercial loading zone sits on it. The point is the middle of the block, on its side of the street. The class meanings are read off the data; the city publishes no key for them.

Of 109,645 numbered block sides, 10,968 are not ordinary streets, 10,583 need a permit, 3,427 are metered and 2,751 are too short.

## How the trip planner works

`planTrip(from, to)` runs five steps, all in the browser:

1. **Locate both addresses.** The street name picks out that street's blocks in the network; the house number picks the block whose address range contains it, and its position within the range gives the point along the block.
2. **Shortlist parking.** Take the 8 candidate spots nearest the destination in a straight line, after dropping any that break a rule for the date (winter overnight ban, street sweeping day, and by default main streets and downtown).
3. **Rank by real walk.** Compute a walking route from each shortlisted spot to the destination and order them by walking distance. A spot across a river or rail line drops down the list here.
4. **Drive there.** Compute a driving route from the start to the best spot. If it cannot be reached, try the next one.
5. **Describe it.** Merge consecutive blocks on the same street into steps and word each turn from the change in direction ("Turn left onto W Belmont Ave for 0.7 mi").

Both kinds of route use A* search over `street_graph.json`. Intersections are nodes and blocks are edges. A* explores outward from the start, always extending the path whose cost so far plus a straight-line estimate of what remains is lowest, so it heads toward the destination instead of searching the whole city.

| | Driving | Walking |
|---|---|---|
| Minimises | Travel time | Distance |
| Cost of a block | Length ÷ speed for its class, plus 4 seconds per block on surface streets | Length |
| Speeds | Expressway 49 mph, ramp 25, arterial 22, collector 19, local 15 | 3 mph |
| One-way streets | Obeyed | Ignored |
| Streets used | Expressways, ramps, arterials, collectors, local, lower level | Arterials, collectors, local, alleys |

A trip starts and ends part-way along a block, so the search is seeded from both ends of the starting block and may finish at either end of the destination block. The speeds are fixed guesses, not measured traffic.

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
- **Parking spots are candidates.** They exclude permit zones and 2019 meters only. A block that is entirely signed no-parking still appears, and the 34 permit-required rows that could not be placed are not excluded.
- **Routes are estimates.** The planner has no traffic, turn restrictions or closures, and its street network dates from 2016.
- **Meters are a 2019 third-party snapshot** with no rates or hours; see `meters.geojson` above.
- **Not covered:** most loading zones, disabled-permit spaces, rush-hour tow zones, hydrants and no-parking signs. No open city data was found for these.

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
| Central Business District boundary | `fe34-kcci` |

Each is at `https://data.cityofchicago.org/d/<ID>`.
