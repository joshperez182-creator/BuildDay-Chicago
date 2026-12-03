# BuildDay-Chicago
Permit parking tracker in Chicago

## Map data

Permit zone lines, address lookup and other parking layers are in [`backend/data`](backend/data). Front-end developers: start with the quick start in [`backend/README.md`](backend/README.md).

## 3D front end (work in progress)

[`web/`](web) is a MapLibre + deck.gl app that shows free, metered and permit-only street parking around a venue in 3D. See [`web/README.md`](web/README.md) to run it. It does not read `backend/data` yet; see "Next steps" there.
