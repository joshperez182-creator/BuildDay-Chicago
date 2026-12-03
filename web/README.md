# Curbside

Going to a show in a Chicago neighborhood you don't know? Curbside shows the street parking around the venue in 3D, ranked the way a driver wants it: **free** first, **metered** second, **permit-only** last.

## Run it

```bash
cd web
npm install
npm run dev
```

## How it works

- **Map:** MapLibre GL (OpenFreeMap tiles, no API key) with deck.gl drawing the 3D buildings, curb lines, walking rings and the arc to the door.
- **Design:** tokens and rules from `DESIGN.md` (Figma, via getdesign.md). The navy map is the page's one colour block; the UI around it is black and white with pill buttons.
- **Data:** City of Chicago open data, fetched in the browser for any destination. The Aragon Ballroom is bundled in `public/data/aragon.json` so the demo opens instantly (`npm run snapshot` refreshes it).

| Type | Rule |
| --- | --- |
| Permit only | The side of the block falls in an active residential permit zone (dataset `u9xt-hiju`). |
| Metered | An arterial or collector street with no permit zone. **Estimated**: the city does not publish meter locations. |
| Free | A local street with no permit zone on that side. |

Street geometry and address ranges come from Street Center Lines (`pr57-gg9e`); building outlines from Building Footprints (`syp8-uezg`).

## Known limits

- Metered streets are a best guess from street class, not real meter data.
- Permit hours, street sweeping and winter bans are not in the data. Check posted signs.
- Walk times are straight-line distance with a city-block factor, not routed.

## Next steps

This app was built before it was connected to the repo's backend, so it has its own small data loader (`src/lib/parking.ts`) that calls the city's API directly.

- Replace the estimated "metered" rule with `backend/data/metered_streets.geojson`, which comes from real meter locations.
- Read permit zones and free streets from `backend/data` so both front ends agree. `free_streets.geojson` is 7.7 MB citywide, so filter it to the area around the venue.
- Surface street sweeping, snow routes and winter overnight bans from `backend/data`.
