import type { LngLat } from './types';

const M_PER_DEG_LAT = 110_574;
const mPerDegLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

/** Project to local metres around an origin. Accurate to well under a metre at neighbourhood scale. */
export function toLocal(p: LngLat, origin: LngLat): [number, number] {
  return [(p[0] - origin[0]) * mPerDegLng(origin[1]), (p[1] - origin[1]) * M_PER_DEG_LAT];
}

export function fromLocal(xy: [number, number], origin: LngLat): LngLat {
  return [origin[0] + xy[0] / mPerDegLng(origin[1]), origin[1] + xy[1] / M_PER_DEG_LAT];
}

/** Shift a line sideways by `metres`. Positive is left of the direction of travel. */
export function offsetPath(path: LngLat[], metres: number): LngLat[] {
  const origin = path[0];
  const pts = path.map((p) => toLocal(p, origin));
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return fromLocal([p[0] + (-dy / len) * metres, p[1] + (dx / len) * metres], origin);
  });
}

/** Nearest point on a line to `target`, with its distance in metres. */
export function nearestOnPath(path: LngLat[], target: LngLat): { point: LngLat; dist: number } {
  let best = { point: path[0], dist: Infinity };
  const pts = path.map((p) => toLocal(p, target));
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const x = ax + t * dx;
    const y = ay + t * dy;
    const dist = Math.hypot(x, y);
    if (dist < best.dist) best = { point: fromLocal([x, y], target), dist };
  }
  return best;
}

export function circle(center: LngLat, radius: number, steps = 96): LngLat[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return fromLocal([Math.cos(a) * radius, Math.sin(a) * radius], center);
  });
}

export function pointInRing(p: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Street grids make the walk longer than the straight line; 1.25 is a fair city-block factor. */
const DETOUR = 1.25;
const WALK_M_PER_MIN = 80;

export const walkMinutes = (metres: number) => Math.max(1, Math.round((metres * DETOUR) / WALK_M_PER_MIN));
export const metresForWalk = (minutes: number) => (minutes * WALK_M_PER_MIN) / DETOUR;
