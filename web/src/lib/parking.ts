import { nearestOnPath, offsetPath, pointInRing, toLocal, walkMinutes } from './geo';
import type { Area, Building, Curb, Kind, LngLat, Spot } from './types';

/**
 * Data comes from the City of Chicago's open data portal:
 *   - Street centre lines (pr57-gg9e): geometry, street class, address range per side.
 *   - Parking Permit Zones (u9xt-hiju): address ranges signed for residential permits.
 *   - Building Footprints (syp8-uezg): outlines and storey counts for the 3D view.
 *
 * The city publishes no meter locations, so "metered" is an estimate: arterial and
 * collector streets, where Chicago's pay boxes are concentrated. "Free" means a local
 * street with no active permit zone on that side of the block.
 */
const PORTAL = 'https://data.cityofchicago.org/resource';

const CURB_OFFSET_M = 6;
const STOREY_M = 3.4;
const DEFAULT_HEIGHT_M = 7;
const VENUE_MIN_HEIGHT_M = 24;

interface StreetRow {
  the_geom: { type: 'MultiLineString'; coordinates: LngLat[][] };
  objectid: string;
  pre_dir?: string;
  street_nam?: string;
  street_typ?: string;
  class?: string;
  l_f_add?: string;
  l_t_add?: string;
  r_f_add?: string;
  r_t_add?: string;
  l_parity?: string;
  r_parity?: string;
}

interface PermitRow {
  zone: string;
  odd_even?: string;
  address_range_low: string;
  address_range_high: string;
  street_direction?: string;
  street_name: string;
  street_type?: string;
  buffer?: string;
}

interface BuildingRow {
  the_geom: { type: 'MultiPolygon'; coordinates: LngLat[][][] };
  stories?: string;
}

async function query<T>(dataset: string, params: Record<string, string>): Promise<T[]> {
  const url = `${PORTAL}/${dataset}.json?${new URLSearchParams(params)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${dataset} responded ${res.status}`);
  return res.json();
}

const round = (p: LngLat): LngLat => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

const streetKey = (dir = '', name = '', type = '') => `${dir}|${name}|${type}`.toUpperCase();

function sideOf(centre: LngLat[], shifted: LngLat[]): Curb['side'] {
  const mid = Math.floor(centre.length / 2);
  const [dx, dy] = toLocal(shifted[mid], centre[mid]);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'East' : 'West';
  return dy > 0 ? 'North' : 'South';
}

/** Building outlines and heights around a point, with the destination's own building marked. */
export async function loadBuildings(center: LngLat, radius = 800): Promise<Building[]> {
  const within = `within_circle(the_geom,${center[1]},${center[0]},${radius})`;
  const buildingRows = await query<BuildingRow>('syp8-uezg', { $where: within, $select: 'the_geom,stories', $limit: '8000' });

  const buildings: Building[] = [];
  let venue: { index: number; score: number } | null = null;
  for (const row of buildingRows) {
    for (const rings of row.the_geom?.coordinates ?? []) {
      const polygon = rings.map((ring) => ring.map(round));
      const stories = Number(row.stories);
      buildings.push({ polygon, height: stories > 0 ? stories * STOREY_M : DEFAULT_HEIGHT_M });
      // The destination's own building: the footprint containing the point, else the closest one.
      const score = pointInRing(center, polygon[0]) ? -1 : nearestOnPath(polygon[0], center).dist;
      if (score < 40 && (!venue || score < venue.score)) venue = { index: buildings.length - 1, score };
    }
  }
  if (venue) {
    const b = buildings[venue.index];
    b.venue = true;
    b.height = Math.max(b.height, VENUE_MIN_HEIGHT_M);
  }

  return buildings;
}

export async function loadArea(name: string, center: LngLat, radius = 800): Promise<Area> {
  const within = `within_circle(the_geom,${center[1]},${center[0]},${radius})`;

  const [streets, buildings] = await Promise.all([
    query<StreetRow>('pr57-gg9e', {
      $where: `${within} AND class in ('2','3','4')`,
      $select:
        'the_geom,objectid,pre_dir,street_nam,street_typ,class,l_f_add,l_t_add,r_f_add,r_t_add,l_parity,r_parity',
      $limit: '5000',
    }),
    loadBuildings(center, radius),
  ]);

  const names = [...new Set(streets.map((s) => s.street_nam).filter(Boolean))] as string[];
  const permits = names.length
    ? await query<PermitRow>('u9xt-hiju', {
        $where: `status='ACTIVE' AND street_name in (${names.map((n) => `'${n.replace(/'/g, "''")}'`).join(',')})`,
        $limit: '20000',
      })
    : [];

  // A buffer row lets residents buy the neighbouring zone's permit; the block itself is not signed.
  const permitsByStreet = new Map<string, PermitRow[]>();
  for (const p of permits) {
    if (p.buffer === 'Y') continue;
    const key = streetKey(p.street_direction, p.street_name, p.street_type);
    permitsByStreet.set(key, [...(permitsByStreet.get(key) ?? []), p]);
  }

  const curbs: Curb[] = [];
  for (const s of streets) {
    const line = s.the_geom?.coordinates?.[0];
    if (!line || line.length < 2 || !s.street_nam) continue;
    const street = [s.pre_dir, titleCase(s.street_nam), titleCase(s.street_typ ?? '')].filter(Boolean).join(' ');
    const rows = permitsByStreet.get(streetKey(s.pre_dir, s.street_nam, s.street_typ)) ?? [];

    const sides = [
      { tag: 'L', from: Number(s.l_f_add), to: Number(s.l_t_add), parity: s.l_parity, shift: CURB_OFFSET_M },
      { tag: 'R', from: Number(s.r_f_add), to: Number(s.r_t_add), parity: s.r_parity, shift: -CURB_OFFSET_M },
    ];
    for (const side of sides) {
      const low = Math.min(side.from, side.to);
      const high = Math.max(side.from, side.to);
      // No addresses on this side means nothing to match a permit against, so leave it unclassified.
      if (!high) continue;

      const permit = rows.find(
        (p) =>
          (!p.odd_even || !side.parity || p.odd_even === side.parity) &&
          Number(p.address_range_low) <= high &&
          Number(p.address_range_high) >= low,
      );
      const kind: Kind = permit ? 'permit' : s.class === '4' ? 'free' : 'metered';

      const path = offsetPath(line, side.shift).map(round);
      const face = sideOf(line, path);
      const block = Math.floor(low / 100) * 100;
      curbs.push({
        id: `${s.objectid}${side.tag}`,
        group: `${street}|${block}|${face}|${kind}`,
        kind,
        street,
        block,
        side: face,
        path,
        dist: Math.round(nearestOnPath(path, center).dist),
        zone: permit?.zone,
      });
    }
  }

  return { name, center, radius, curbs, buildings };
}

/** Collapse curb segments into block faces, nearest first. */
export function toSpots(area: Area): Spot[] {
  const byGroup = new Map<string, Spot>();
  for (const c of area.curbs) {
    const existing = byGroup.get(c.group);
    if (existing && existing.dist <= c.dist) continue;
    byGroup.set(c.group, {
      group: c.group,
      kind: c.kind,
      street: c.street,
      block: c.block,
      side: c.side,
      dist: c.dist,
      walkMin: walkMinutes(c.dist),
      zone: c.zone,
      anchor: nearestOnPath(c.path, area.center).point,
    });
  }
  return [...byGroup.values()].sort((a, b) => a.dist - b.dist);
}
