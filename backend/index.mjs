/*
 * One entry point for front ends. Import what you need; data files load themselves
 * the first time they are used and are cached after that.
 *
 *   import { planTrip } from './backend/index.mjs';
 *
 *   const trip = await planTrip('233 S Wacker Dr', '1060 W Addison St');
 *   if (trip.ok) {
 *     trip.spot;   // where to park
 *     trip.drive;  // { distance, minutes, coords, steps }
 *     trip.walk;   // { distance, minutes, coords, steps }
 *   } else {
 *     trip.message; // why not
 *   }
 *
 * In a page without a bundler, use <script type="module">. With Vite or similar, copy
 * backend/data into the app's public folder and call configure({ dataUrl: '/data/' }) once.
 */
import './permit-lookup.js';
import './parking-spots.js';
import './route-planner.js';

/** The underlying helpers, for anything the functions below do not cover. */
export const PermitLookup = globalThis.PermitLookup;
export const ParkingSpots = globalThis.ParkingSpots;
export const RoutePlanner = globalThis.RoutePlanner;

// Built in two steps so bundlers do not mistake the data folder for an asset to inline.
const here = import.meta.url;
const settings = {
  dataUrl: new URL('data/', here).href,
  fetchJson: async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
    return res.json();
  },
};
const cache = new Map();

/**
 * Change where data files are loaded from, or how.
 *   dataUrl    folder URL holding street_graph.json, parking_spots.json and the rest
 *   fetchJson  async (url) => parsed JSON, to replace the default fetch()
 */
export function configure(options = {}) {
  if (options.dataUrl) settings.dataUrl = options.dataUrl.endsWith('/') ? options.dataUrl : options.dataUrl + '/';
  if (options.fetchJson) settings.fetchJson = options.fetchJson;
  cache.clear();
}

function file(name, prepare = (x) => x) {
  if (!cache.has(name)) {
    const pending = settings.fetchJson(settings.dataUrl + name).then(prepare);
    pending.catch(() => cache.delete(name)); // let a failed download be retried
    cache.set(name, pending);
  }
  return cache.get(name);
}

const graph = () => file('street_graph.json', RoutePlanner.load);
const spots = () => file('parking_spots.json', ParkingSpots.decode);
const sweeping = () => file('sweeping_schedule.json');
const permits = () => file('permit_lookup.json');

/** Start the downloads early (for example on page load) so the first search is instant. */
export function preload() {
  return Promise.all([graph(), spots(), sweeping()]).then(() => undefined);
}

/**
 * Plan a whole trip: drive from `from` to the candidate parking spot with the shortest
 * walk to `to`, then walk the rest. `from` and `to` are Chicago street addresses or
 * { lat, lng }. Options are listed in index.d.mts (TripOptions).
 */
export async function planTrip(from, to, options = {}) {
  const [g, s, sweep] = await Promise.all([graph(), spots(), options.sweeping === false ? null : sweeping()]);
  const opts = { ...options, ParkingSpots };
  if (sweep) opts.sweeping = sweep; else delete opts.sweeping;
  return RoutePlanner.plan(g, s, from, to, opts);
}

/** Candidate parking spots nearest a point or address, closest first. */
export async function nearestSpots(where, options = {}) {
  const [g, s, sweep] = await Promise.all([graph(), spots(), options.sweeping === false ? null : sweeping()]);
  const point = typeof where === 'string' ? RoutePlanner.geocode(g, where) : where;
  if (!point) return [];
  const opts = { ...options };
  if (sweep) opts.sweeping = sweep; else delete opts.sweeping;
  return ParkingSpots.nearest(s, { lat: point.lat, lng: point.lng }, opts);
}

/** A route on its own. mode is 'drive' (default) or 'walk'. Resolves to null if there is none. */
export async function route(from, to, mode = 'drive') {
  return RoutePlanner.route(await graph(), from, to, mode);
}

/** Chicago street address -> { lat, lng, street, number }, or null if it cannot be placed. */
export async function geocode(address) {
  return RoutePlanner.geocode(await graph(), address);
}

/** The permit zone record covering an address, or null if it is in none. */
export async function findPermit(address) {
  return PermitLookup.find(await permits(), address);
}

const curbIndex = () => file('curbs/index.json');

/**
 * Every classified block side within `radius` metres of a point: free, metered or
 * permit-only, with the line to draw. Only the small area files around the point are
 * downloaded. Each result has `meters`, the straight-line distance from the point to
 * the nearest part of the block, and results are sorted nearest first.
 */
export async function curbsNear(where, radius = 800) {
  const point = typeof where === 'string' ? await geocode(where) : where;
  if (!point) return [];
  const { tile_degrees: size, tiles } = await curbIndex();
  const known = new Set(tiles);
  const kx = 111320 * Math.cos((point.lat * Math.PI) / 180);
  const ky = 110574;
  const reach = radius + 400; // a block's midpoint can sit in the next tile over
  const wanted = [];
  for (let x = Math.floor((point.lng - reach / kx) / size); x <= Math.floor((point.lng + reach / kx) / size); x++) {
    for (let y = Math.floor((point.lat - reach / ky) / size); y <= Math.floor((point.lat + reach / ky) / size); y++) {
      if (known.has(`${x}_${y}`)) wanted.push(`curbs/${x}_${y}.json`);
    }
  }
  const loaded = await Promise.all(wanted.map((name) => file(name)));
  const out = [];
  for (const curbs of loaded) {
    for (const curb of curbs) {
      let best = Infinity;
      for (let i = 0; i < curb.path.length - 1; i++) {
        const ax = (curb.path[i][0] - point.lng) * kx, ay = (curb.path[i][1] - point.lat) * ky;
        const dx = (curb.path[i + 1][0] - point.lng) * kx - ax, dy = (curb.path[i + 1][1] - point.lat) * ky - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
      }
      if (best <= radius) out.push({ ...curb, meters: Math.round(best) });
    }
  }
  return out.sort((a, b) => a.meters - b.meters);
}
