import { ColumnLayer, PolygonLayer } from '@deck.gl/layers';
import { fromLocal, toLocal } from './geo';
import { palette } from './theme';
import type { LngLat } from './types';

/**
 * The little car and the little walker that travel the route. Both are built from deck.gl
 * primitives (boxes and cylinders) rather than 3D model files, so there is nothing to load.
 * They are sized in screen pixels: a real 4.6 m car would vanish on a citywide route.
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

/** A box footprint: `length` along the heading, `width` across it, shifted `forward` metres. */
function box(track: Track, xy: [number, number], heading: number, length: number, width: number, forward = 0) {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const corners: [number, number][] = [
    [length / 2, width / 2],
    [length / 2, -width / 2],
    [-length / 2, -width / 2],
    [-length / 2, width / 2],
  ];
  return corners.map(([l, w]) =>
    fromLocal([xy[0] + (l + forward) * cos - w * sin, xy[1] + (l + forward) * sin + w * cos], track.origin),
  );
}

const material = { ambient: 0.7, diffuse: 0.5, shininess: 10 };
const CAR_PX = 40;
const WALKER_PX = 38;

interface Part {
  polygon: LngLat[];
  height: number;
  color: [number, number, number];
}

/** A low body with a shorter cabin set toward the back: enough to read as a car. */
export function carLayers(track: Track, t: number, mpp: number) {
  const { xy, heading } = pointAt(track, t);
  const k = Math.max(1, (CAR_PX * mpp) / 4.6);
  const parts: Part[] = [
    { polygon: box(track, xy, heading, 4.6 * k, 2 * k), height: 0.95 * k, color: palette.white },
    { polygon: box(track, xy, heading, 2.3 * k, 1.75 * k, -0.35 * k), height: 1.65 * k, color: palette.lilac },
  ];
  return [
    new PolygonLayer<Part>({
      id: 'mover-car',
      data: parts,
      getPolygon: (d) => d.polygon,
      extruded: true,
      getElevation: (d) => d.height,
      getFillColor: (d) => d.color,
      material,
    }),
  ];
}

/** A pawn-shaped figure, body and head, that bobs with each step. */
export function walkerLayers(track: Track, t: number, mpp: number, seconds: number) {
  const { xy } = pointAt(track, t);
  const k = Math.max(0.6, (WALKER_PX * mpp) / 1.9);
  const [lng, lat] = fromLocal(xy, track.origin);
  const bob = Math.abs(Math.sin(seconds * 7)) * 0.16 * k;
  const column = (id: string, z: number, radius: number, height: number) =>
    new ColumnLayer<{ position: [number, number, number] }>({
      id,
      data: [{ position: [lng, lat, z] }],
      getPosition: (d) => d.position,
      radius,
      diskResolution: 20,
      extruded: true,
      getElevation: height,
      getFillColor: palette.white,
      material,
    });
  return [
    column('mover-walker-body', bob, 0.42 * k, 1.2 * k),
    column('mover-walker-head', bob + 1.3 * k, 0.34 * k, 0.6 * k),
  ];
}
