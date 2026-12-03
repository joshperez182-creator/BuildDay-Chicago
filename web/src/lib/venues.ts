import type { LngLat, Venue } from './types';

export const VENUES: Venue[] = [
  { name: 'Aragon Ballroom', detail: '1106 W Lawrence Ave', center: [-87.658, 41.9694], snapshot: '/data/aragon.json' },
  { name: 'Riviera Theatre', detail: '4746 N Racine Ave', center: [-87.659926, 41.968559] },
  { name: 'Metro', detail: '3730 N Clark St', center: [-87.659003, 41.949784] },
  { name: 'Thalia Hall', detail: '1807 S Allport St', center: [-87.657285, 41.857722] },
];

/** Chicago city limits, used to keep place search local. */
const CHICAGO_BBOX = '-87.94,41.644,-87.524,42.023';

interface PhotonFeature {
  geometry: { coordinates: LngLat };
  properties: { name?: string; housenumber?: string; street?: string; district?: string; city?: string };
}

/** Look up a venue or address with Photon, a free geocoder built on OpenStreetMap. */
export async function searchPlaces(text: string): Promise<Venue[]> {
  const params = new URLSearchParams({ q: text, lat: '41.88', lon: '-87.63', limit: '5', bbox: CHICAGO_BBOX });
  const res = await fetch(`https://photon.komoot.io/api/?${params}`);
  if (!res.ok) throw new Error(`Place search responded ${res.status}`);
  const { features } = (await res.json()) as { features: PhotonFeature[] };
  const seen = new Set<string>();
  return features.flatMap((f) => {
    const p = f.properties;
    const address = [p.housenumber, p.street].filter(Boolean).join(' ');
    const name = p.name ?? address;
    if (!name) return [];
    const detail = [p.name ? address : '', p.district ?? p.city].filter(Boolean).join(' · ');
    const key = `${name}|${detail}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ name, detail, center: f.geometry.coordinates }];
  });
}
