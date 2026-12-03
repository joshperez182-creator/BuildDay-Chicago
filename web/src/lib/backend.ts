/**
 * Bridge to the repo's backend (../backend): classified curbs come from its data files and
 * trips from its route planner, so this app and the data pipeline always agree.
 */
import { configure, curbsNear, planTrip, preload } from '../../../backend/index.mjs';
import type { Curb as BackendCurb, Trip, TripFound } from '../../../backend/index.mjs';
import { loadBuildings } from './parking';
import { searchPlaces } from './venues';
import type { Area, Building, Curb, LngLat, Venue } from './types';

export type { Trip, TripFound };

// scripts/sync-data.mjs copies backend/data into public/data, which Vite serves here.
configure({ dataUrl: `${import.meta.env?.BASE_URL ?? '/'}data/` });

/** Start downloading the street network and spot list so the first trip does not wait. */
export function warmUp() {
  preload().catch((error) => console.warn('Trip data did not preload', error));
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export function toCurb(c: BackendCurb): Curb {
  const street = titleCase(c.street);
  const block = Math.floor(c.low / 100) * 100;
  return {
    id: c.id,
    group: `${street}|${block}|${c.face}|${c.kind}`,
    kind: c.kind,
    street,
    block,
    side: c.face,
    path: c.path,
    dist: c.meters,
    zone: c.zone || undefined,
  };
}

async function snapshotBuildings(url: string): Promise<Building[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Snapshot responded ${res.status}`);
  return ((await res.json()) as Area).buildings;
}

/**
 * Everything the map needs around a destination. Curbs come from the backend's tiles;
 * building outlines still come from the city (or the bundled snapshot) and are optional:
 * if they fail to load the parking still shows.
 */
export async function loadArea(venue: Venue, radius = 800): Promise<Area> {
  const [lng, lat] = venue.center;
  const buildings = (venue.snapshot ? snapshotBuildings(venue.snapshot) : loadBuildings(venue.center, radius)).catch(
    (error) => {
      console.warn('Buildings did not load', error);
      return [] as Building[];
    },
  );
  const [curbs, shapes] = await Promise.all([curbsNear({ lat, lng }, radius), buildings]);
  return { name: venue.name, center: venue.center, radius, curbs: curbs.map(toCurb), buildings: shapes };
}

/**
 * Drive from `start` to the candidate spot with the shortest walk to the venue, then walk.
 * `start` is tried as a Chicago street address first, then as a place name.
 */
export async function planTripTo(start: string, venue: Venue): Promise<Trip> {
  const to = { lat: venue.center[1], lng: venue.center[0] };
  let trip = await planTrip(start, to);
  if (!trip.ok && trip.reason === 'from_not_found') {
    const [place] = await searchPlaces(start).catch(() => [] as Venue[]);
    if (place) trip = await planTrip({ lat: place.center[1], lng: place.center[0] }, to);
  }
  if (trip.ok) {
    const last = trip.walk.steps[trip.walk.steps.length - 1];
    if (last) last.text = `Arrive at ${venue.name}`;
  }
  return trip;
}

/** The planner returns [lat, lng]; the map wants [lng, lat]. */
export const toPath = (coords: [number, number][]): LngLat[] => coords.map(([lat, lng]) => [lng, lat]);
