import { route as backendRoute, type BackendRoute } from './backend';
import type { LngLat } from './types';

/**
 * Directions come from the repo's backend, which finds paths on its own Chicago street
 * graph in the browser. A trip that starts outside the city is off that graph, so those
 * fall back to the OSRM servers run by the OpenStreetMap community (free and keyless;
 * fine for a demo, not for production traffic).
 */
const SERVER = 'https://routing.openstreetmap.de';

export type Mode = 'car' | 'foot';

export type Turn = 'depart' | 'arrive' | 'straight' | 'left' | 'right' | 'slight-left' | 'slight-right' | 'uturn';

export interface Step {
  text: string;
  turn: Turn;
  /** Metres travelled after this instruction, before the next one. */
  distance: number;
}

export interface Route {
  mode: Mode;
  path: LngLat[];
  distance: number;
  /** Seconds. */
  duration: number;
  steps: Step[];
}

interface OsrmStep {
  name: string;
  distance: number;
  maneuver: { type: string; modifier?: string; bearing_after?: number };
}

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const compass = (bearing = 0) => COMPASS[Math.round(bearing / 45) % 8];

function describe(step: OsrmStep, destination: string): Pick<Step, 'text' | 'turn'> {
  const { type, modifier = 'straight', bearing_after } = step.maneuver;
  const onto = step.name ? ` onto ${step.name}` : '';
  const on = step.name ? ` on ${step.name}` : '';

  if (type === 'depart') return { turn: 'depart', text: `Head ${compass(bearing_after)}${on}` };
  if (type === 'arrive') return { turn: 'arrive', text: `Arrive at ${destination}` };
  if (type === 'roundabout' || type === 'rotary') return { turn: 'straight', text: `Go through the roundabout${onto}` };
  if (type === 'merge') return { turn: 'straight', text: `Merge${onto}` };
  if (type === 'on ramp') return { turn: 'slight-right', text: `Take the ramp${onto}` };
  if (type === 'off ramp') return { turn: 'slight-right', text: `Take the exit${onto}` };

  switch (modifier) {
    case 'uturn':
      return { turn: 'uturn', text: `Make a U-turn${on}` };
    case 'left':
    case 'sharp left':
      return { turn: 'left', text: `Turn left${onto}` };
    case 'right':
    case 'sharp right':
      return { turn: 'right', text: `Turn right${onto}` };
    case 'slight left':
      return { turn: 'slight-left', text: `Keep left${onto}` };
    case 'slight right':
      return { turn: 'slight-right', text: `Keep right${onto}` };
    default:
      return { turn: 'straight', text: `Continue${on || ' straight'}` };
  }
}

async function osrmRoute(mode: Mode, from: LngLat, to: LngLat, destination: string): Promise<Route> {
  const url = `${SERVER}/routed-${mode}/route/v1/driving/${from.join(',')};${to.join(',')}?overview=full&geometries=geojson&steps=true`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Directions responded ${res.status}`);
  const data = await res.json();
  const route = data.routes?.[0];
  if (data.code !== 'Ok' || !route) throw new Error(`No route: ${data.code}`);

  const steps: Step[] = (route.legs[0].steps as OsrmStep[]).map((s) => ({
    ...describe(s, destination),
    distance: s.distance,
  }));
  return { mode, path: route.geometry.coordinates, distance: route.distance, duration: route.duration, steps };
}

function turnOf(text: string): Turn {
  if (/^(Head|Walk|Drive)\b/.test(text)) return 'depart';
  if (/^(Arrive|Park)\b/.test(text)) return 'arrive';
  if (/U-turn/i.test(text)) return 'uturn';
  if (/^(Keep|Bear) left|slight left/i.test(text)) return 'slight-left';
  if (/^(Keep|Bear) right|slight right/i.test(text)) return 'slight-right';
  if (/^Turn left/.test(text)) return 'left';
  if (/^Turn right/.test(text)) return 'right';
  return 'straight';
}

/** Reshape a backend route for this app: [lng, lat] points and a turn per step. */
export function fromBackend(found: BackendRoute): Route {
  return {
    mode: found.mode === 'drive' ? 'car' : 'foot',
    path: found.coords.map(([lat, lng]) => [lng, lat]),
    distance: found.meters,
    duration: found.seconds,
    steps: found.steps.map((step) => ({
      // The backend ends each step with its length; the list shows that in its own column.
      text: step.text.replace(/ for [\d.,]+ (ft|mi)$/, ''),
      turn: turnOf(step.text),
      distance: step.meters,
    })),
  };
}

export async function fetchRoute(mode: Mode, from: LngLat, to: LngLat, destination: string): Promise<Route> {
  const found = await backendRoute(
    { lat: from[1], lng: from[0] },
    { lat: to[1], lng: to[0] },
    mode === 'car' ? 'drive' : 'walk',
  );
  return found ? fromBackend(found) : osrmRoute(mode, from, to, destination);
}
