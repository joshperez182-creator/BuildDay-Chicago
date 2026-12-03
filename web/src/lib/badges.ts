import checkCircle from '@phosphor-icons/core/assets/bold/check-circle-bold.svg?raw';
import currencyDollar from '@phosphor-icons/core/assets/bold/currency-dollar-bold.svg?raw';
import prohibit from '@phosphor-icons/core/assets/bold/prohibit-bold.svg?raw';
import { kindStyle, palette } from './theme';
import type { Area, Kind, LngLat } from './types';
import { metresForWalk } from './geo';

/** Phosphor glyph per parking type: go here, pay here, stay away. */
const glyph: Record<Kind, string> = { free: checkCircle, metered: currencyDollar, permit: prohibit };

/** Badge diameter in pixels. Size follows the same hierarchy as the curb lines. */
export const badgeSize: Record<Kind, number> = { free: 30, metered: 20, permit: 14 };

/** Permit badges fade back with their lines; they mark blocks to skip, not places to go. */
export const badgeOpacity: Record<Kind, number> = { free: 1, metered: 0.9, permit: 0.6 };

const SIZE = 64;

function badgeUrl(kind: Kind): string {
  const paths = (glyph[kind].match(/<path[^>]*\/>/g) ?? []).join('');
  const [r, g, b] = kindStyle[kind].color;
  // Phosphor draws on a 256 grid; scale it to sit inside the disc with an even margin.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
    <circle cx="32" cy="32" r="29.5" fill="rgb(${r},${g},${b})" stroke="${palette.navy}" stroke-width="3"/>
    <g transform="translate(12 12) scale(${40 / 256})" fill="#000">${paths}</g>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const badgeIcon: Record<Kind, { id: string; url: string; width: number; height: number }> = {
  free: { id: 'free', url: badgeUrl('free'), width: SIZE, height: SIZE },
  metered: { id: 'metered', url: badgeUrl('metered'), width: SIZE, height: SIZE },
  permit: { id: 'permit', url: badgeUrl('permit'), width: SIZE, height: SIZE },
};

export interface Badge {
  kind: Kind;
  position: LngLat;
}

/**
 * One badge per block per type, placed mid-block. When both sides of a street share a type
 * the badge lands on the centre line instead of doubling up.
 */
export function toBadges(area: Area): Badge[] {
  const limit = metresForWalk(10);
  const blocks = new Map<string, { kind: Kind; lng: number; lat: number; n: number }>();
  for (const c of area.curbs) {
    if (c.dist > limit) continue;
    const a = c.path[0];
    const b = c.path[c.path.length - 1];
    const key = `${c.street}|${c.block}|${c.kind}`;
    const entry = blocks.get(key) ?? { kind: c.kind, lng: 0, lat: 0, n: 0 };
    entry.lng += (a[0] + b[0]) / 2;
    entry.lat += (a[1] + b[1]) / 2;
    entry.n += 1;
    blocks.set(key, entry);
  }
  return [...blocks.values()].map((e) => ({ kind: e.kind, position: [e.lng / e.n, e.lat / e.n] }));
}
