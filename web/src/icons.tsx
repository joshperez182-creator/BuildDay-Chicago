import {
  ArrowRightIcon,
  CheckCircleIcon,
  CrosshairIcon,
  CurrencyDollarIcon,
  MagnifyingGlassIcon,
  MinusIcon,
  PlusIcon,
  ProhibitIcon,
  type Icon,
} from '@phosphor-icons/react';
import type { Kind } from './lib/types';

/** One icon family for the whole surface: Phosphor, coloured by the parent's text colour. */
const make = (Glyph: Icon) => () => <Glyph size={20} aria-hidden="true" />;

export const IconPlus = make(PlusIcon);
export const IconMinus = make(MinusIcon);
export const IconTarget = make(CrosshairIcon);
export const IconSearch = make(MagnifyingGlassIcon);
export const IconArrow = make(ArrowRightIcon);

const kindGlyph: Record<Kind, Icon> = { free: CheckCircleIcon, metered: CurrencyDollarIcon, permit: ProhibitIcon };

/** The same glyph the map badges use, bold to sit beside the 540-weight section title. */
export function KindIcon({ kind }: { kind: Kind }) {
  const Glyph = kindGlyph[kind];
  return <Glyph size={18} weight="bold" aria-hidden="true" />;
}
