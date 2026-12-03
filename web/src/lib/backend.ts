/**
 * The repo's backend is the source of truth for parking spots and for routing. It is plain
 * JavaScript that runs in the browser: it loads its data files once and plans trips locally,
 * with no server to call.
 */
import { configure, nearestSpots, planTrip, route } from '../../../backend/index.mjs';

export type { NearbySpot, Route as BackendRoute, TripFound } from '../../../backend/index.mjs';

const DATA_URL = '/backend-data/';
configure({ dataUrl: DATA_URL });

export { nearestSpots, planTrip, route };

const files = new Map<string, Promise<unknown>>();

/** A backend data file the entry point does not wrap, such as the street-line layers. */
export function dataFile<T>(name: string): Promise<T> {
  if (!files.has(name)) {
    const pending = fetch(DATA_URL + name).then((res) => {
      if (!res.ok) throw new Error(`${name} responded ${res.status}`);
      return res.json();
    });
    pending.catch(() => files.delete(name));
    files.set(name, pending);
  }
  return files.get(name) as Promise<T>;
}

/**
 * This app is for an evening out, not for leaving the car overnight, so blocks under the
 * winter 3am to 7am ban stay on offer; the backend still attaches the warning to each.
 */
export const SPOT_OPTIONS = { overnight: false } as const;
