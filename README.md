# BuildDay-Chicago
Permit parking tracker in Chicago

**Try it live:** [curbside-chicago.vercel.app](https://curbside-chicago.vercel.app)

## Watch the demo

[![Curbside: park close, walk the rest. Watch the 20-second demo on YouTube](docs/curbside-video.jpg)](https://youtu.be/jKSp0tAdxNU)

[Watch the 20-second demo on YouTube](https://youtu.be/jKSp0tAdxNU). Music: Sascha Ende, ende.app (CC BY 4.0).

## Map data

Permit zone lines, address lookup and other parking layers are in [`backend/data`](backend/data). Front-end developers: start with the quick start in [`backend/README.md`](backend/README.md).

Trip planning (drive to the nearest candidate spot, then walk) is one import: `import { planTrip } from './backend/index.mjs'`.

## 3D front end (work in progress)

[`web/`](web) is a MapLibre + deck.gl app that shows free, metered and permit-only street parking around a venue in 3D. See [`web/README.md`](web/README.md) to run it. It imports the backend (`planTrip`, `nearestSpots`, `route`) and reads `backend/data` directly.
