/** Types for index.mjs. Coordinates in `coords` are [lat, lng]. */

export interface LatLng { lat: number; lng: number }

export interface Place extends LatLng {
  street?: string;
  number?: number;
  /** True when the house number fell just outside the block's recorded range. */
  approximate?: boolean;
}

export interface Spot extends LatLng {
  id: string;
  /** For display, e.g. "3600-3650 N Seminary Ave (even side)". */
  name: string;
  street: string;
  low: number;
  high: number;
  side: 'even' | 'odd';
  streetClass: 'local' | 'collector' | 'arterial';
  winterOvernightBan: boolean;
  snowRoute: boolean;
  bufferBlock: boolean;
  downtown: boolean;
  sweepSection: string | null;
}

export interface NearbySpot extends Spot {
  /** Straight-line metres from the search point. */
  meters: number;
  walkMinutes: number;
  /** Rules that apply to this block, as sentences to show the user. */
  warnings: string[];
}

export interface Step {
  /** e.g. "Turn left onto W Belmont Ave for 0.7 mi". */
  text: string;
  street: string | null;
  meters: number;
  lat: number;
  lng: number;
}

export interface Route {
  mode: 'drive' | 'walk';
  meters: number;
  seconds: number;
  minutes: number;
  /** e.g. "7.0 mi" or "350 ft". */
  distance: string;
  /** The path as [lat, lng] points. Swap to [lng, lat] for MapLibre or deck.gl. */
  coords: [number, number][];
  steps: Step[];
}

export interface SpotOptions {
  /** How many spots to return (default 5). */
  limit?: number;
  /** Straight-line search radius in metres (default 800). */
  maxMeters?: number;
  /** When the car will be parked (default now). Drives the seasonal rules. */
  date?: Date;
  /** Car stays overnight: in season, skip winter overnight ban streets (default true). */
  overnight?: boolean;
  /** 2+ inches of snow on the ground: skip snow routes (default false). */
  snow?: boolean;
  /** Set false to ignore street sweeping days (default: blocks swept on `date` are skipped). */
  sweeping?: false;
  /** Also offer arterials and collectors (default false). */
  mainStreets?: boolean;
  /** Also offer Central Business District blocks (default false). */
  downtown?: boolean;
}

export interface TripOptions extends SpotOptions {
  /** How many nearby spots to compare by real walking distance (default 8). */
  candidates?: number;
}

export interface TripFound {
  ok: true;
  from: Place;
  to: Place;
  spot: NearbySpot;
  drive: Route;
  walk: Route;
  totalMinutes: number;
  alternatives: { spot: NearbySpot; walkMeters: number; walkMinutes: number }[];
}

export interface TripNotFound {
  ok: false;
  reason: 'from_not_found' | 'to_not_found' | 'no_spot' | 'no_route';
  /** A sentence to show the user. */
  message: string;
  from?: Place;
  to?: Place;
}

export type Trip = TripFound | TripNotFound;

export interface PermitRecord {
  street: string;
  number: number;
  low: number;
  high: number;
  side: 'even' | 'odd';
  zone: string;
  /** "buffer" means anyone may park there. */
  kind: 'permit_required' | 'buffer';
  drawn: boolean;
  row_id: string;
}

/** One side of one block, classified. `path` is [lng, lat] points, ready for MapLibre or deck.gl. */
export interface Curb {
  id: string;
  /** "metered" means a pay box is on record for the block (2019 data). */
  kind: 'free' | 'metered' | 'permit';
  /** Upper case, e.g. "W WILSON AVE". */
  street: string;
  low: number;
  high: number;
  /** Which side of the street this is. */
  face: 'North' | 'South' | 'East' | 'West';
  path: [number, number][];
  /** Permit zone number, on permit curbs. */
  zone?: string;
  /** Free, but residents may hold the neighbouring zone's permit. */
  buffer?: true;
  winter_overnight_ban?: true;
  snow_route?: true;
  /** Straight-line metres from the search point to the nearest part of the block. */
  meters: number;
}

export function curbsNear(where: string | LatLng, radius?: number): Promise<Curb[]>;
export function configure(options: { dataUrl?: string; fetchJson?: (url: string) => Promise<unknown> }): void;
export function preload(): Promise<void>;
export function planTrip(from: string | LatLng, to: string | LatLng, options?: TripOptions): Promise<Trip>;
export function nearestSpots(where: string | LatLng, options?: SpotOptions): Promise<NearbySpot[]>;
export function route(from: string | LatLng, to: string | LatLng, mode?: 'drive' | 'walk'): Promise<Route | null>;
export function geocode(address: string): Promise<Place | null>;
export function findPermit(address: string): Promise<PermitRecord | null>;

/** The underlying helpers (see their source files for the full API). */
export const RoutePlanner: Record<string, (...args: any[]) => any>;
export const ParkingSpots: Record<string, (...args: any[]) => any>;
export const PermitLookup: Record<string, (...args: any[]) => any>;
