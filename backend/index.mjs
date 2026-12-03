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

const settings = {
  dataUrl: new URL('./data/', import.meta.url).href,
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
