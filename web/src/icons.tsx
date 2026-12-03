import {
  ArrowBendUpLeftIcon,
  ArrowBendUpRightIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ArrowUpLeftIcon,
  ArrowUpRightIcon,
  ArrowUUpLeftIcon,
  CheckCircleIcon,
  CrosshairIcon,
  CurrencyDollarIcon,
  MapPinIcon,
  MinusIcon,
  NavigationArrowIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ProhibitIcon,
  XIcon,
  type Icon,
} from '@phosphor-icons/react';
import type { Turn } from './lib/route';
import type { Kind } from './lib/types';

/** One icon family for the whole surface: Phosphor, coloured by the parent's text colour. */
const make = (Glyph: Icon) => () => <Glyph size={20} aria-hidden="true" />;

export const IconPlus = make(PlusIcon);
export const IconMinus = make(MinusIcon);
export const IconTarget = make(CrosshairIcon);
export const IconArrow = make(ArrowRightIcon);
export const IconBack = make(ArrowLeftIcon);
export const IconClose = make(XIcon);
export const IconLocate = make(NavigationArrowIcon);
export const IconPause = make(PauseIcon);
export const IconPlay = make(PlayIcon);

const kindGlyph: Record<Kind, Icon> = { free: CheckCircleIcon, metered: CurrencyDollarIcon, permit: ProhibitIcon };

/** The same glyph the map badges use, bold to sit beside the 540-weight section title. */
export function KindIcon({ kind }: { kind: Kind }) {
  const Glyph = kindGlyph[kind];
  return <Glyph size={18} weight="bold" aria-hidden="true" />;
}

const turnGlyph: Record<Turn, Icon> = {
  depart: NavigationArrowIcon,
  arrive: MapPinIcon,
  straight: ArrowUpIcon,
  left: ArrowBendUpLeftIcon,
  right: ArrowBendUpRightIcon,
  'slight-left': ArrowUpLeftIcon,
  'slight-right': ArrowUpRightIcon,
  uturn: ArrowUUpLeftIcon,
};

export function TurnIcon({ turn }: { turn: Turn }) {
  const Glyph = turnGlyph[turn];
  return <Glyph size={20} aria-hidden="true" />;
}
