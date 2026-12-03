# Curbside

Driving somewhere in Chicago you don't know? Curbside shows the street parking around any destination in 3D, ranked the way a driver wants it: **free** first, **metered** second, **permit-only** last. Then it takes you the whole way:

1. **Choose parking.** Type where you're starting and where you're going (type-ahead search), then pick a block.
2. **Drive.** Turn-by-turn directions to the block you chose, with a little car on the route.
3. **Walk.** Tap "I've parked" for walking directions from your car to the door.

## Run it

```bash
cd web
npm install
npm run dev
```

## How it works

- **Map:** MapLibre GL (OpenFreeMap tiles, no API key) with deck.gl drawing the 3D buildings, curb lines, walking rings and the arc to the door.
- **Design:** tokens and rules from `DESIGN.md` (Figma, via getdesign.md). The navy map is the page's one colour block; the UI around it is black and white with pill buttons.
- **Parking data and routing:** the repo's backend, imported straight from `../backend/index.mjs`. Nothing is duplicated here: Vite serves `backend/data` at `/backend-data/` in dev and copies it into the build (see `vite.config.ts`).
  - `nearestSpots` supplies the free blocks, with the backend's warnings (buffer blocks, winter ban, snow routes, sweeping).
  - `planTrip` picks the recommended spot (shortest real walk) and returns its drive and walk in one call.
  - `route` gives the drive and the walk for any other spot the user picks.
  - `metered_streets.geojson` and `permit_zones.geojson` draw the metered and permit-only lines.
- **Search:** Photon, a free type-ahead geocoder built on OpenStreetMap. No API key, which Google's Places Autocomplete needs.
- **From the city directly:** building outlines for the 3D view, and street centre lines to turn each backend spot (a point) into a curb line on the correct side.

| Type | Source |
| --- | --- |
| Free | Backend candidate spots: block sides with no permit zone or meter on record. |
| Metered | Backend street lines built from June 2019 meter records. |
| Permit only | Backend permit zone lines with `kind: "permit_required"`. Buffer blocks are left out because anyone may park there. |

## Known limits

- Meter data is from 2019. Signs, hydrants, driveways and loading zones are not in any of the data.
- The backend's street graph covers Chicago only. A trip that starts outside the city falls back to the public OSRM servers for directions, which are fine for a demo but not for production traffic.
- The app asks the backend for spots with `overnight: false`: it assumes an evening out, so blocks under the winter 3am to 7am ban stay listed with a warning.
- Walk times in the list are the backend's straight-line estimates; the walking directions use a real route, so the two can differ by a minute or two.
- The car and walker are built from simple shapes, not 3D model files.
- `../src` at the repo root holds an earlier copy of this app with driving directions. It has no `package.json` beside it, so it does not run from there; this folder is the working app.

## 3D models

The car and the walker in `public/models` are by [Kenney](https://kenney.nl) and are CC0 (public domain): the sedan from the Car Kit, repainted, and the character from the 3D Platformer Starter Kit, with only its walk animation kept.
