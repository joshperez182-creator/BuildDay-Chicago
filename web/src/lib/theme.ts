import type { Kind } from './types';

/**
 * Map colours for deck.gl and MapLibre, which take values rather than CSS variables.
 * Every value mirrors a token in DESIGN.md; the same tokens live in styles.css.
 */
type RGB = [number, number, number];

export const palette = {
  navy: '#1f1d3d', // block-navy: the map is the page's one colour block
  navyDeep: '#181630',
  navyRoad: '#2c2a52',
  navyRoadMajor: '#37346a',
  white: [255, 255, 255] as RGB,
  building: [52, 49, 98] as RGB,
  magenta: [255, 61, 139] as RGB, // accent-magenta: used once, for the destination
};

/** Ordered by how much the driver wants each one: the hierarchy the map draws. */
export const KINDS: Kind[] = ['free', 'metered', 'permit'];

export const kindStyle: Record<Kind, { color: RGB; width: number; alpha: number; dash?: [number, number] }> = {
  free: { color: [220, 238, 177], width: 9, alpha: 255 }, // block-lime
  metered: { color: [197, 176, 244], width: 5, alpha: 235 }, // block-lilac
  permit: { color: [243, 201, 182], width: 2.5, alpha: 150, dash: [3, 3] }, // block-coral
};
