import type { Kind } from './types';

export const KIND_LABEL: Record<Kind, string> = {
  free: 'Free',
  metered: 'Metered',
  permit: 'Permit only',
};

export const KIND_NOTE: Record<Kind, string> = {
  free: 'Blocks with no permit zone or meter on record.',
  metered: 'Streets with pay boxes, from 2019 meter records.',
  permit: 'Residents with a zone sticker only. Skip these.',
};

const plural = new Intl.PluralRules('en-US');

export const blocks = (n: number) => `${n} ${plural.select(n) === 'one' ? 'block' : 'blocks'}`;
