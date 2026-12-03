import type { LngLat, Place } from './types';

/** A few very different destinations, so the empty state shows this is not only for shows. */
export const EXAMPLES: Place[] = [
  { name: 'Aragon Ballroom', detail: '1106 W Lawrence Ave', center: [-87.658, 41.9694] },
  { name: 'Wrigley Field', detail: '1060 W Addison St', center: [-87.655333, 41.948438] },
  { name: 'The Art Institute of Chicago', detail: '111 S Michigan Ave', center: [-87.623713, 41.879585] },
  { name: 'Garfield Park Conservatory', detail: '300 N Central Park Ave', center: [-87.717166, 41.886341] },
];

const BBOX = {
  /** Chicago city limits: parking data only exists here. */
  city: '-87.94,41.644,-87.524,42.023',
  /** Chicagoland, for where a trip starts. */
  region: '-88.6,41.3,-87.2,42.5',
};

export type PlaceScope = keyof typeof BBOX;

interface PhotonFeature {
  geometry: { coordinates: LngLat };
  properties: { name?: string; housenumber?: string; street?: string; district?: string; city?: string };
}

/**
 * Type-ahead suggestions from Photon, a free geocoder built on OpenStreetMap. It needs no
 * API key, which Google's Places Autocomplete does.
 */
export async function suggestPlaces(text: string, scope: PlaceScope, signal?: AbortSignal): Promise<Place[]> {
  const params = new URLSearchParams({ q: text, lat: '41.88', lon: '-87.63', limit: '6', bbox: BBOX[scope] });
  const res = await fetch(`https://photon.komoot.io/api/?${params}`, { signal });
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

/** The browser's location, as a place a trip can start from. */
export function locateMe(): Promise<Place> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Geolocation is unavailable'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ name: 'Your location', center: [pos.coords.longitude, pos.coords.latitude] }),
      reject,
      { timeout: 8000, maximumAge: 60_000 },
    );
  });
}
