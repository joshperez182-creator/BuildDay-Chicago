import { dataFile, nearestSpots, SPOT_OPTIONS, type NearbySpot } from './backend';
import { nearestOnPath, offsetPath, pointInRing, toLocal, walkMinutes } from './geo';
import type { Area, Building, Curb, LngLat, Spot } from './types';

/**
 * Which blocks are free, metered or permit-only comes from the repo's backend:
 *   - Free: its candidate spots (block sides with no permit zone or meter on record).
 *   - Metered: its street lines built from the 2019 parking meter records.
 *   - Permit: its permit zone lines, leaving out buffer blocks, which anyone may use.
 *
 * The backend stores each free spot as a point. To draw it as a curb, this module matches it
 * to the city's street centre line for that block (the dataset the backend was built from)
 * and shifts the line to the correct side. Building outlines also come from the city.
 */
const PORTAL = 'https://data.cityofchicago.org/resource';

const CURB_OFFSET_M = 6;
const STOREY_M = 3.4;
const DEFAULT_HEIGHT_M = 7;
const VENUE_MIN_HEIGHT_M = 24;

interface StreetRow {
  the_geom: { type: 'MultiLineString'; coordinates: LngLat[][] };
  pre_dir?: string;
  street_nam?: string;
  street_typ?: string;
  l_f_add?: string;
  l_t_add?: string;
  r_f_add?: string;
  r_t_add?: string;
  l_parity?: string;
  r_parity?: string;
}

interface BuildingRow {
  the_geom: { type: 'MultiPolygon'; coordinates: LngLat[][][] };
  stories?: string;
}

interface Lines<P> {
  features: { geometry: { coordinates: LngLat[][] }; properties: P }[];
}

interface MeteredProps {
  street: string;
  sides: string;
  spaces?: number;
  as_of?: string;
}

interface PermitProps {
  row_id: string;
  zone: string;
  street: string;
  address_low: number;
  side: 'odd' | 'even';
  kind: 'permit_required' | 'buffer';
}

async function query<T>(dataset: string, params: Record<string, string>): Promise<T[]> {
  const res = await fetch(`${PORTAL}/${dataset}.json?${new URLSearchParams(params)}`);
  if (!res.ok) throw new Error(`${dataset} responded ${res.status}`);
  return res.json();
}

const round = (p: LngLat): LngLat => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];

/** "N CLIFTON AVE" to "N Clifton Ave". */
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

const hundredBlock = (address: number) => Math.floor(address / 100) * 100;

function compassSide(centre: LngLat[], shifted: LngLat[]): string {
  const mid = Math.floor(centre.length / 2);
  const [dx, dy] = toLocal(shifted[mid], centre[mid]);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'East side' : 'West side';
  return dy > 0 ? 'North side' : 'South side';
}

/** Lines from a backend layer that pass within `radius` of the destination. */
function nearby<P>(layer: Lines<P>, center: LngLat, radius: number) {
  const reach = radius / 80_000; // generous degrees, to skip most of the city cheaply
  const out: { path: LngLat[]; dist: number; props: P; index: number }[] = [];
  layer.features.forEach((feature, index) => {
    for (const part of feature.geometry.coordinates) {
      if (part.length < 2) continue;
      const [lng, lat] = part[0];
      if (Math.abs(lng - center[0]) > reach * 2 || Math.abs(lat - center[1]) > reach * 2) continue;
      const dist = nearestOnPath(part, center).dist;
      if (dist <= radius) out.push({ path: part.map(round), dist: Math.round(dist), props: feature.properties, index });
    }
  });
  return out;
}

export async function loadArea(name: string, center: LngLat, radius = 800): Promise<Area> {
  const within = `within_circle(the_geom,${center[1]},${center[0]},${radius + 150})`;

  const [free, metered, permits, streets, buildingRows] = await Promise.all([
    nearestSpots({ lat: center[1], lng: center[0] }, { ...SPOT_OPTIONS, limit: 2000, maxMeters: radius }),
    dataFile<Lines<MeteredProps>>('metered_streets.geojson'),
    dataFile<Lines<PermitProps>>('permit_zones.geojson'),
    query<StreetRow>('pr57-gg9e', {
      $where: within,
      $select: 'the_geom,pre_dir,street_nam,street_typ,l_f_add,l_t_add,r_f_add,r_t_add,l_parity,r_parity',
      $limit: '5000',
    }),
    query<BuildingRow>('syp8-uezg', { $where: within, $select: 'the_geom,stories', $limit: '8000' }),
  ]);

  // Index every side of every block by the same key the backend's spots carry.
  const blockSides = new Map<string, { line: LngLat[]; shift: number }>();
  for (const s of streets) {
    const line = s.the_geom?.coordinates?.[0];
    if (!line || line.length < 2 || !s.street_nam) continue;
    const street = [s.pre_dir, s.street_nam, s.street_typ].filter(Boolean).join(' ').toUpperCase();
    const sides = [
      { from: Number(s.l_f_add), to: Number(s.l_t_add), parity: s.l_parity, shift: CURB_OFFSET_M },
      { from: Number(s.r_f_add), to: Number(s.r_t_add), parity: s.r_parity, shift: -CURB_OFFSET_M },
    ];
    for (const side of sides) {
      const low = Math.min(side.from, side.to);
      if (!low) continue;
      blockSides.set(`${street}|${low}|${side.parity === 'E' ? 'even' : 'odd'}`, { line, shift: side.shift });
    }
  }

  const curbs: Curb[] = [];
  let unmatched = 0;
  for (const spot of free as NearbySpot[]) {
    const match = blockSides.get(`${spot.street}|${spot.low}|${spot.side}`);
    if (!match) {
      unmatched++;
      continue;
    }
    const path = offsetPath(match.line, match.shift).map(round);
    curbs.push({
      id: spot.id,
      group: spot.id,
      kind: 'free',
      street: titleCase(spot.street),
      block: hundredBlock(spot.low),
      side: compassSide(match.line, path),
      path,
      dist: spot.meters,
      walkMin: spot.walkMinutes,
      warnings: spot.warnings,
    });
  }
  if (unmatched) console.warn(`${unmatched} backend spots had no matching street line and are not drawn`);

  for (const m of nearby(metered, center, radius)) {
    const year = m.props.as_of?.slice(0, 4);
    curbs.push({
      id: `metered-${m.index}-${curbs.length}`,
      group: `metered-${m.index}`,
      kind: 'metered',
      street: titleCase(m.props.street),
      block: 0,
      side: m.props.sides === 'both' ? 'Both sides' : `${titleCase(m.props.sides)} side`,
      path: m.path,
      dist: m.dist,
      note: m.props.spaces ? `About ${m.props.spaces} spaces${year ? ` (${year})` : ''}` : undefined,
    });
  }

  for (const p of nearby(permits, center, radius)) {
    if (p.props.kind !== 'permit_required') continue;
    curbs.push({
      id: `permit-${p.props.row_id}-${curbs.length}`,
      group: `permit-${p.props.row_id}`,
      kind: 'permit',
      street: titleCase(p.props.street),
      block: hundredBlock(p.props.address_low),
      side: `${titleCase(p.props.side)}-numbered side`,
      path: p.path,
      dist: p.dist,
      zone: p.props.zone,
    });
  }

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

  return { name, center, radius, curbs, buildings };
}

/** Collapse curb segments into the rows the list shows, nearest first. */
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
      walkMin: c.walkMin ?? walkMinutes(c.dist),
      zone: c.zone,
      note: c.note,
      warnings: c.warnings,
      anchor: nearestOnPath(c.path, area.center).point,
    });
  }
  return [...byGroup.values()].sort((a, b) => a.dist - b.dist);
}
