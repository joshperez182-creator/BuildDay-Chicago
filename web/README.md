# Curbside

Going to a show in a Chicago neighborhood you don't know? Curbside shows the street parking around the venue in 3D, ranked the way a driver wants it: **free** first, **metered** second, **permit-only** last.

## Run it

```bash
cd web
npm install
npm run dev
```

`npm run dev` and `npm run build` first copy the data they need from `../backend/data` into `public/data` (`scripts/sync-data.mjs`), so the backend folder has to be present.

## How it works

- **Map:** MapLibre GL (OpenFreeMap tiles, no API key) with deck.gl drawing the 3D buildings, curb lines, walking rings, the arc to the door and the planned route.
- **Design:** tokens and rules from `DESIGN.md` (Figma, via getdesign.md). The navy map is the page's one colour block; the UI around it is black and white with pill buttons.
- **Parking data:** the repo's backend, through `src/lib/backend.ts`. Curbs come from `backend/data/curbs`, small area files of classified block sides, so the map and the data pipeline always agree.
- **Directions:** type a starting address and the backend's trip planner (`backend/index.mjs`) picks the candidate spot with the shortest walk to the venue, then returns the drive and the walk with turn-by-turn steps. It runs in the browser; no routing service is called.
- **Buildings:** outlines still come from the City of Chicago's Building Footprints (`syp8-uezg`), or from the bundled Aragon snapshot. If they fail to load, the parking still shows.

| Type | Rule |
| --- | --- |
| Permit only | The side of the block falls in an active residential permit zone. |
| Metered | A pay box is on record for that side of the block (2019 meter data) and no permit is required. |
| Free | A local street outside downtown with no permit zone and no meter on record. |

Unmetered main streets and downtown blocks are not drawn: the data cannot tell whether parking is allowed there.

## Known limits

- Meter locations are a 2019 snapshot, and a block is drawn as metered even if the meters cover only part of it.
- A "free" block is a candidate, not a guarantee. Signs, hydrants and loading zones are not in the data.
- Permit hours are not in the data. Check posted signs.
- The list's walk times are straight-line distance with a city-block factor. The planned trip's walk is routed.
- Drive times assume clear roads; there is no traffic, turn-restriction or closure data.
- A starting point is matched as a Chicago street address first, then as a place name through Photon.

## Next steps

- Show street sweeping days, snow routes and winter overnight bans on the list rows; the planner already avoids them and the curb data carries the flags.
- Highlight the chosen block face in the list when a trip is planned.
- `src/lib/parking.ts` still holds the original city-API curb loader. Only its building loader and `toSpots` are used now; `npm run snapshot` still uses the old loader.
