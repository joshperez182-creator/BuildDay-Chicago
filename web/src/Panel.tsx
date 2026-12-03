import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { LoadState, RouteState } from './App';
import { PlaceField } from './PlaceField';
import { IconArrow, IconBack, KindIcon, TurnIcon } from './icons';
import { blocks, KIND_LABEL, KIND_NOTE } from './lib/copy';
import { formatDistance, formatDuration } from './lib/format';
import { EXAMPLES } from './lib/places';
import { KINDS } from './lib/theme';
import type { Kind, Place, Spot, Stage } from './lib/types';

interface Props {
  origin: Place | null;
  originError: string;
  destination: Place | null;
  load: LoadState;
  spots: Spot[];
  hidden: Set<Kind>;
  focus: Spot | null;
  /** The spot the backend's trip planner picked, if it found one. */
  recommended: string | null;
  stage: Stage;
  routeState: RouteState;
  onPickOrigin: (place: Place | null) => void;
  onLocate: () => void;
  onPickDestination: (place: Place | null) => void;
  onRetryLoad: () => void;
  onToggleKind: (kind: Kind) => void;
  onSelect: (group: string) => void;
  onDrive: () => void;
  onWalk: () => void;
  onArrive: () => void;
  onBackToChoose: () => void;
  onBackToDrive: () => void;
  onRetryRoute: () => void;
  onRestart: () => void;
}

const PREVIEW_ROWS = 3;
const STEP: Record<Stage, string> = {
  choose: 'Step 1 of 3 · Choose parking',
  drive: 'Step 2 of 3 · Drive',
  walk: 'Step 3 of 3 · Walk',
  arrived: 'Trip complete',
};

const spotName = (spot: Spot) => (spot.block ? `${spot.block} ${spot.street}` : spot.street);

/** Side of the street, plus whichever extra fact this kind of block carries. */
const spotDetail = (spot: Spot) => [spot.side, spot.zone ? `Zone ${spot.zone}` : spot.note].filter(Boolean).join(' · ');

export function Panel(props: Props) {
  const { stage, destination, focus } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);

  // Each stage is a new view: start it at the top and move focus to its heading.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    scroller.current?.scrollTo({ top: 0 });
    heading.current?.focus();
  }, [stage]);

  const title =
    stage === 'drive' && focus
      ? `Drive to ${spotName(focus)}`
      : stage === 'walk' && destination
        ? `Walk to ${destination.name}`
        : stage === 'arrived' && destination
          ? `You’ve arrived at ${destination.name}`
          : 'Where are you headed?';

  let body: ReactNode;
  let action: ReactNode = null;

  if (stage === 'choose' || !destination || !focus) {
    body = <Choose {...props} />;
    if (focus && destination) {
      action = (
        <ActionBar
          summary={`Park at ${spotName(focus)}`}
          detail={`${KIND_LABEL[focus.kind]} · ${focus.side} · ${focus.walkMin} min walk`}
        >
          <button type="button" className="button button--primary" onClick={props.onDrive}>
            Get directions
            <IconArrow />
          </button>
        </ActionBar>
      );
    }
  } else if (stage === 'arrived') {
    body = (
      <>
        <section className="best" aria-labelledby="car-title">
          <p className="eyebrow">Your car</p>
          <h2 className="best__title" id="car-title">
            {spotName(focus)}
          </h2>
          <p className="best__detail">
            {focus.side} of the street. {KIND_LABEL[focus.kind]} parking, a <span className="num">{focus.walkMin}</span>{' '}
            min walk back.
          </p>
        </section>
        <button type="button" className="button button--primary button--start" onClick={props.onRestart}>
          Plan another trip
        </button>
      </>
    );
  } else {
    const driving = stage === 'drive';
    body = (
      <>
        <button
          type="button"
          className="button button--quiet"
          onClick={driving ? props.onBackToChoose : props.onBackToDrive}
        >
          <IconBack />
          {driving ? 'Change parking spot' : 'Back to the drive'}
        </button>
        <Directions
          routeState={props.routeState}
          from={driving ? (props.origin?.name ?? 'Your location') : spotName(focus)}
          onRetry={props.onRetryRoute}
        />
      </>
    );
    action = (
      <ActionBar
        summary={driving ? `Parking at ${spotName(focus)}` : `Parked at ${spotName(focus)}`}
        detail={`${KIND_LABEL[focus.kind]} · ${focus.side}`}
      >
        <button type="button" className="button button--primary" onClick={driving ? props.onWalk : props.onArrive}>
          {driving ? 'I’ve parked' : 'I’ve arrived'}
          <IconArrow />
        </button>
      </ActionBar>
    );
  }

  return (
    <aside className="panel" aria-label="Trip planner">
      <div className="panel__scroll" ref={scroller}>
        <header className="panel__header">
          <p className="eyebrow">{destination ? STEP[stage] : 'Curbside · Chicago'}</p>
          <h1 className="title" ref={heading} tabIndex={-1}>
            {title}
          </h1>
        </header>
        {body}
        <footer className="panel__footer">
          <p>
            Parking data comes from the City of Chicago and 2019 meter records. Signs, hydrants and driveways are not in
            it, so check the block before you park. Map and search © OpenStreetMap contributors.
          </p>
        </footer>
      </div>
      {action}
    </aside>
  );
}

/** The decision that moves the trip forward, pinned so it never scrolls out of reach. */
function ActionBar({ summary, detail, children }: { summary: string; detail: string; children: ReactNode }) {
  return (
    <div className="action-bar">
      <p className="action-bar__text">
        <span className="action-bar__summary">{summary}</span>
        <span className="action-bar__detail">{detail}</span>
      </p>
      {children}
    </div>
  );
}

function Choose(props: Props) {
  const { origin, originError, destination, load, spots, hidden, focus, recommended } = props;
  const byKind = (kind: Kind) => spots.filter((s) => s.kind === kind);
  // The planner's pick has the shortest real walk; fall back to the nearest free, then metered.
  const best = spots.find((s) => s.group === recommended) ?? byKind('free')[0] ?? byKind('metered')[0];
  const name = destination?.name ?? '';

  const status =
    load === 'loading'
      ? `Finding parking near ${name}`
      : load === 'ready'
        ? `Parking near ${name}: ${KINDS.map((k) => `${blocks(byKind(k).length)} ${KIND_LABEL[k].toLowerCase()}`).join(', ')}.`
        : '';

  return (
    <>
      <div className="fields">
        <PlaceField
          label="Starting from"
          placeholder="Your location"
          scope="region"
          value={origin}
          error={originError}
          onLocate={props.onLocate}
          onPick={props.onPickOrigin}
        />
        <PlaceField
          label="Going to"
          placeholder="Search a place or address"
          scope="city"
          value={destination}
          onPick={props.onPickDestination}
        />
      </div>

      {/* Rendered empty first so screen readers announce each update. */}
      <p className="visually-hidden" role="status">
        {status}
      </p>

      {load === 'idle' && (
        <section className="intro" aria-labelledby="intro-title">
          <p id="intro-title">
            Search anywhere in Chicago to see free, metered and permit-only street parking around it. Pick a spot, drive
            there, then walk the rest.
          </p>
          <div className="chips" role="group" aria-label="Example destinations">
            {EXAMPLES.map((place) => (
              <button key={place.name} type="button" className="chip" onClick={() => props.onPickDestination(place)}>
                {place.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {load === 'loading' && (
        <div className="loading" aria-hidden="true">
          <p>Finding parking near {name}…</p>
          <div className="loading__bar" />
        </div>
      )}

      {load === 'error' && (
        <div className="notice notice--block" role="alert">
          <p>Unable to load parking near {name}. Check your connection and try again.</p>
          <button type="button" className="button button--primary" onClick={props.onRetryLoad}>
            Try again
          </button>
        </div>
      )}

      {load === 'ready' && !best && (
        <p className="notice notice--block">
          No street parking on record within a 10 min walk of {name}. Try a nearby address.
        </p>
      )}

      {load === 'ready' && best && (
        <>
          <section className="best" aria-labelledby="best-title">
            <p className="eyebrow">
              {best.kind === 'free' ? 'Shortest walk from free parking' : 'No free parking nearby · closest metered'}
            </p>
            <h2 className="best__title" id="best-title">
              {spotName(best)}
            </h2>
            <p className="best__detail">
              {best.side} of the street. <span className="num">{best.walkMin}</span> min walk to {name}.
            </p>
            <button
              type="button"
              className="button button--secondary"
              aria-pressed={focus?.group === best.group}
              onClick={() => props.onSelect(best.group)}
            >
              {focus?.group === best.group ? 'Spot chosen' : 'Choose this spot'}
            </button>
          </section>

          {KINDS.map((kind) => (
            <KindSection
              key={`${name}-${kind}`}
              kind={kind}
              spots={byKind(kind)}
              shown={!hidden.has(kind)}
              focusGroup={focus?.group ?? null}
              onToggle={() => props.onToggleKind(kind)}
              onSelect={props.onSelect}
            />
          ))}
        </>
      )}
    </>
  );
}

function Directions({ routeState, from, onRetry }: { routeState: RouteState; from: string; onRetry: () => void }) {
  if (routeState.status === 'error') {
    return (
      <div className="notice notice--block" role="alert">
        <p>Unable to get directions. Check your connection and try again.</p>
        <button type="button" className="button button--primary" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  if (routeState.status !== 'ready') {
    return (
      <div className="loading">
        <p role="status">Getting directions…</p>
        <div className="loading__bar" aria-hidden="true" />
      </div>
    );
  }

  const { route } = routeState;
  return (
    <section className="directions" aria-label="Directions">
      <p className="directions__summary" role="status">
        <span className="directions__time num">{formatDuration(route.duration)}</span>
        <span className="num">
          {formatDistance(route.distance)} from {from}
        </span>
      </p>
      <ol className="steps">
        {route.steps.map((step, i) => (
          <li key={i} className="step">
            <span className="step__icon">
              <TurnIcon turn={step.turn} />
            </span>
            <span className="step__text">{step.text}</span>
            {step.distance > 0 && <span className="step__distance num">{formatDistance(step.distance)}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

interface SectionProps {
  kind: Kind;
  spots: Spot[];
  shown: boolean;
  focusGroup: string | null;
  onToggle: () => void;
  onSelect: (group: string) => void;
}

function KindSection({ kind, spots, shown, focusGroup, onToggle, onSelect }: SectionProps) {
  const [expanded, setExpanded] = useState(false);
  const titleId = useId();
  const rows = expanded ? spots : spots.slice(0, PREVIEW_ROWS);

  return (
    <section className={`kind kind--${kind}`} aria-labelledby={titleId}>
      <div className="kind__head">
        <span className="swatch" aria-hidden="true">
          <span className="swatch__badge">
            <KindIcon kind={kind} />
          </span>
        </span>
        <div className="kind__heading">
          <h2 className="kind__title" id={titleId}>
            {KIND_LABEL[kind]} <span className="kind__count num">{blocks(spots.length)}</span>
          </h2>
          <p className="kind__note">{KIND_NOTE[kind]}</p>
        </div>
        <label className="switch">
          <input type="checkbox" checked={shown} onChange={onToggle} />
          <span className="switch__track" aria-hidden="true" />
          <span className="visually-hidden">Show {KIND_LABEL[kind].toLowerCase()} on map</span>
        </label>
      </div>

      {spots.length > 0 && (
        <ul className="spots">
          {rows.map((spot) => (
            <li key={spot.group}>
              <button
                type="button"
                className="spot"
                aria-pressed={focusGroup === spot.group}
                onClick={() => onSelect(spot.group)}
              >
                <span className="spot__text">
                  <span className="spot__name">{spotName(spot)}</span>
                  <span className="spot__detail">{spotDetail(spot)}</span>
                  {spot.warnings?.map((warning) => (
                    <span key={warning} className="spot__warning">
                      {warning}
                    </span>
                  ))}
                </span>
                <span className="spot__walk num">{spot.walkMin} min</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {spots.length > PREVIEW_ROWS && (
        <button type="button" className="button button--quiet" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer' : `Show all ${spots.length}`}
        </button>
      )}
    </section>
  );
}
