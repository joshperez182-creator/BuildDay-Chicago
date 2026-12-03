export type Kind = 'free' | 'metered' | 'permit';

export type LngLat = [number, number];

/** One side of one street segment, classified. */
export interface Curb {
  id: string;
  /** Curbs sharing a group are the same block face (street + block + side + kind). */
  group: string;
  kind: Kind;
  street: string;
  block: number;
  side: 'North' | 'South' | 'East' | 'West';
  path: LngLat[];
  /** Straight-line metres from the destination to the nearest point on this curb. */
  dist: number;
  zone?: string;
}

export interface Building {
  polygon: LngLat[][];
  height: number;
  venue?: boolean;
}

export interface Area {
  name: string;
  center: LngLat;
  radius: number;
  curbs: Curb[];
  buildings: Building[];
}

/** A block face as shown in the list: every curb segment in one group. */
export interface Spot {
  group: string;
  kind: Kind;
  street: string;
  block: number;
  side: Curb['side'];
  dist: number;
  walkMin: number;
  zone?: string;
  /** Point on the block face nearest the destination. */
  anchor: LngLat;
}

export interface Venue {
  name: string;
  detail?: string;
  center: LngLat;
  /** Bundled snapshot to load instead of calling the city's API. */
  snapshot?: string;
}
