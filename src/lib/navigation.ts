import { toLocal } from './geo';
import type { LngLat } from './types';

/**
 * Driving directions to a parking spot.
 *
 * Routes come from OSRM, a free router built on OpenStreetMap. The public servers need no
 * API key but are meant for light use; swap ROUTERS for a hosted router before real traffic.
 */
const ROUTERS = [
  'https://router.project-osrm.org/route/v1/driving',
  'https://routing.openstreetmap.de/routed-car/route/v1/driving',
];

export interface RouteStep {
  text: string;
  metres: number;
}

export interface Route {
  /** The drive, start to parking spot. */
  path: LngLat[];
  metres: number;
  seconds: number;
  steps: RouteStep[];
}

interface OsrmStep {
  name?: string;
  distance: number;
  maneuver: { type: string; modifier?: string };
}

interface OsrmResponse {
  code: string;
  routes?: {
    distance: number;
    duration: number;
    geometry: { coordinates: LngLat[] };
    legs: { steps: OsrmStep[] }[];
  }[];
}

function stepText(step: OsrmStep): string {
  const road = step.name || 'the road';
  const turn = step.maneuver.modifier ?? '';
  switch (step.maneuver.type) {
    case 'depart':
      return `Head out on ${road}`;
    case 'arrive':
      return 'Arrive at the parking spot';
    case 'turn':
      return turn === 'uturn' ? `Make a U-turn onto ${road}` : `Turn ${turn} onto ${road}`;
    case 'new name':
      return `Continue onto ${road}`;
    case 'merge':
      return `Merge ${turn} onto ${road}`.replace('  ', ' ');
    case 'on ramp':
      return `Take the ramp${step.name ? ` onto ${step.name}` : ''}`;
    case 'off ramp':
      return `Take the exit${step.name ? ` toward ${step.name}` : ''}`;
    case 'fork':
      return `Keep ${turn} at the fork`.replace('  ', ' ');
    case 'end of road':
      return `At the end of the road, turn ${turn} onto ${road}`;
    case 'roundabout':
    case 'rotary':
      return `Take the roundabout onto ${road}`;
    default:
      return turn ? `Go ${turn} on ${road}` : `Continue on ${road}`;
  }
}

/** Driving route between two points. Tries each router in turn and throws if none answers. */
export async function driveRoute(from: LngLat, to: LngLat): Promise<Route> {
  const query = `${from[0]},${from[1]};${to[0]},${to[1]}?overview=full&geometries=geojson&steps=true`;
  let noRoute = false;
  for (const base of ROUTERS) {
    try {
      const res = await fetch(`${base}/${query}`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) continue;
      const data = (await res.json()) as OsrmResponse;
      const route = data.routes?.[0];
      if (data.code !== 'Ok' || !route) {
        noRoute = true;
        continue;
      }
      return {
        path: route.geometry.coordinates,
        metres: route.distance,
        seconds: route.duration,
        steps: (route.legs[0]?.steps ?? []).map((s) => ({ text: stepText(s), metres: s.distance })),
      };
    } catch {
      // Network error or timeout: try the next router.
    }
  }
  throw new Error(noRoute ? 'No driving route between those points' : 'Routing service unavailable');
}

/** The device's position. Rejects when location is blocked, unsupported or slow. */
export function currentPosition(): Promise<LngLat> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Location is not available in this browser'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve([pos.coords.longitude, pos.coords.latitude]),
      (error) => reject(new Error(error.message)),
      { timeout: 10000, maximumAge: 60000 },
    );
  });
}

/** Hand the drive to Google Maps for live turn-by-turn. Without `from` it starts at the user's location. */
export function mapsLink(to: LngLat, from?: LngLat): string {
  const params = new URLSearchParams({ api: '1', travelmode: 'driving', destination: `${to[1]},${to[0]}` });
  if (from) params.set('origin', `${from[1]},${from[0]}`);
  return `https://www.google.com/maps/dir/?${params}`;
}

/** The last `metres` of a path, for framing the approach when the whole drive is too long to show. */
export function routeTail(path: LngLat[], metres: number): LngLat[] {
  let walked = 0;
  for (let i = path.length - 1; i > 0; i--) {
    const [dx, dy] = toLocal(path[i - 1], path[i]);
    walked += Math.hypot(dx, dy);
    if (walked >= metres) return path.slice(i - 1);
  }
  return path;
}

export function formatDistance(metres: number): string {
  const miles = metres / 1609.344;
  if (miles < 0.1) return `${Math.max(50, Math.round((metres * 3.28084) / 50) * 50)} ft`;
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}
