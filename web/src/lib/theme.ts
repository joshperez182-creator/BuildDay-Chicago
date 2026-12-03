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
  lilac: [197, 176, 244] as RGB, // block-lilac
  magenta: [255, 61, 139] as RGB, // accent-magenta: used once, for the destination
};

/** Ordered by how much the driver wants each one: the hierarchy the map draws. */
export const KINDS: Kind[] = ['free', 'metered', 'permit'];

/**
 * Three steps of emphasis, each using several cues at once so the order survives a glance:
 * free is widest, brightest and glows; metered is a plain mid-weight line; permit is a thin,
 * faded dash. Badge size and opacity in badges.ts follow the same steps.
 */
export const kindStyle: Record<
  Kind,
  { color: RGB; width: number; alpha: number; glow?: { width: number; alpha: number }; dash?: [number, number] }
> = {
  free: { color: [220, 238, 177], width: 11, alpha: 255, glow: { width: 30, alpha: 46 } }, // block-lime
  metered: { color: [197, 176, 244], width: 4, alpha: 200 }, // block-lilac
  permit: { color: [243, 201, 182], width: 2, alpha: 105, dash: [3, 4] }, // block-coral
};
