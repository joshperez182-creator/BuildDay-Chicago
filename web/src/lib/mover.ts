import { ScenegraphLayer } from '@deck.gl/mesh-layers';
import { fromLocal, toLocal } from './geo';
import type { LngLat } from './types';

/**
 * The little car and the little walker that travel the route, drawn from two small glTF
 * models in `public/models`. They are sized in screen pixels: a real 4.6 m car would vanish
 * on a citywide route.
 */

export interface Track {
  origin: LngLat;
  points: [number, number][];
  /** Metres from the start to each point. */
  along: number[];
  length: number;
}

export function toTrack(path: LngLat[]): Track {
  const origin = path[0];
  const points = path.map((p) => toLocal(p, origin));
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return { origin, points, along, length: along[along.length - 1] };
}

/** Position and direction of travel at `t`, from 0 (start) to 1 (end). */
export function pointAt(track: Track, t: number): { xy: [number, number]; heading: number } {
  const target = Math.min(1, Math.max(0, t)) * track.length;
  let i = 1;
  while (i < track.along.length - 1 && track.along[i] < target) i++;
  const [ax, ay] = track.points[i - 1];
  const [bx, by] = track.points[i] ?? track.points[i - 1];
  const span = track.along[i] - track.along[i - 1] || 1;
  const f = (target - track.along[i - 1]) / span;
  return { xy: [ax + (bx - ax) * f, ay + (by - ay) * f], heading: Math.atan2(by - ay, bx - ax) };
}

/** Metres per screen pixel at a zoom level (MapLibre uses 512 px tiles). */
export const metresPerPixel = (zoom: number, lat: number) =>
  (78271.517 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;

const CAR_PX = 40;
const WALKER_PX = 38;
/** The models' own sizes, in their units: the car's length and the walker's height. */
const CAR_LENGTH = 2.5;
const WALKER_HEIGHT = 0.9;
/** Both models are drawn nose-first along -Z with Y up; this turns that to face the direction of travel. */
const YAW_OFFSET = -90;
const models = {
  car: `${import.meta.env.BASE_URL}models/car.glb`,
  walker: `${import.meta.env.BASE_URL}models/walker.glb`,
};

interface Mover {
  position: LngLat;
  yaw: number;
}

function mover(track: Track, t: number): Mover {
  const { xy, heading } = pointAt(track, t);
  return { position: fromLocal(xy, track.origin), yaw: (heading * 180) / Math.PI + YAW_OFFSET };
}

/** A low-poly sedan (Kenney Car Kit, CC0), repainted in the accent magenta so it leads on the navy map. */
export function carLayers(track: Track, t: number, mpp: number) {
  const k = Math.max(1, (CAR_PX * mpp) / 4.6);
  return [
    new ScenegraphLayer<Mover>({
      id: 'mover-car',
      data: [mover(track, t)],
      scenegraph: models.car,
      getPosition: (d) => d.position,
      getOrientation: (d) => [0, d.yaw, 90],
      sizeScale: (4.6 * k) / CAR_LENGTH,
      _lighting: 'pbr',
    }),
  ];
}

/** A little character (Kenney Starter Kit, CC0) that plays its own walk cycle while it moves. */
export function walkerLayers(track: Track, t: number, mpp: number, walking: boolean) {
  const k = Math.max(0.6, (WALKER_PX * mpp) / 1.9);
  return [
    new ScenegraphLayer<Mover>({
      id: 'mover-walker',
      data: [mover(track, t)],
      scenegraph: models.walker,
      getPosition: (d) => d.position,
      getOrientation: (d) => [0, d.yaw, 90],
      sizeScale: (1.9 * k) / WALKER_HEIGHT,
      _animations: { '*': { playing: walking, speed: 1.4 } },
      _lighting: 'pbr',
    }),
  ];
}
