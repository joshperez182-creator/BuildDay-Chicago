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
  /** Ready to show: "East side", "Both sides", "Odd-numbered side". */
  side: string;
  path: LngLat[];
  /** Straight-line metres from the destination to the nearest point on this curb. */
  dist: number;
  /** Walking minutes from the backend, when it supplied them. */
  walkMin?: number;
  zone?: string;
  /** Extra fact for the list, such as how many metered spaces. */
  note?: string;
  /** Rules the backend attached to this block, as sentences. */
  warnings?: string[];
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
  side: string;
  dist: number;
  walkMin: number;
  zone?: string;
  note?: string;
  warnings?: string[];
  /** Point on the block face nearest the destination. */
  anchor: LngLat;
}

export interface Place {
  name: string;
  detail?: string;
  center: LngLat;
}

/** Where the trip is: picking a spot, driving to it, walking from it, or done. */
export type Stage = 'choose' | 'drive' | 'walk' | 'arrived';
