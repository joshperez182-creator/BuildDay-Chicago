import { useId, useState, type FormEvent } from 'react';
import { IconArrow } from './icons';
import { formatDistance, formatDuration, mapsLink } from './lib/navigation';
import { searchPlaces } from './lib/venues';
import type { LngLat, Spot } from './lib/types';
import type { Nav } from './useNavigation';

interface Props {
  nav: Nav;
  /** The block face directions would go to: the focused one, else the best bet. */
  target: Spot | null;
  venueName: string;
  onStart: (target: Spot) => void;
  onStartFrom: (target: Spot, from: LngLat, fromLabel: string) => void;
  onEnd: () => void;
}

const PREVIEW_STEPS = 4;

const spotName = (spot: Spot) => `${spot.block} ${spot.street}`;

export function NavCard({ nav, target, venueName, onStart, onStartFrom, onEnd }: Props) {
  const inputId = useId();
  const [text, setText] = useState('');
  const [lookup, setLookup] = useState<'idle' | 'searching' | 'empty' | 'error'>('idle');
  const [expanded, setExpanded] = useState(false);

  if (nav.status === 'idle') {
    if (!target) return null;
    return (
      <section className="nav" aria-label="Directions">
        <button type="button" className="button button--primary" onClick={() => onStart(target)}>
          Get directions to {spotName(target)}
          <IconArrow />
        </button>
      </section>
    );
  }

  if (nav.status === 'locating' || nav.status === 'routing') {
    return (
      <div className="loading" role="status">
        <p className="loading__text">
          {nav.status === 'locating' ? 'Finding your location…' : `Finding the drive to ${spotName(nav.target)}…`}
        </p>
        <div className="loading__bar" />
      </div>
    );
  }

  if (nav.status === 'needs-start') {
    const submit = async (event: FormEvent) => {
      event.preventDefault();
      const query = text.trim();
      if (!query) return;
      setLookup('searching');
      try {
        const [place] = await searchPlaces(query);
        if (!place) return setLookup('empty');
        setLookup('idle');
        onStartFrom(nav.target, place.center, place.name);
      } catch {
        setLookup('error');
      }
    };
    return (
      <section className="nav nav--card" aria-label="Directions">
        <form className="search" onSubmit={submit}>
          <label className="search__label" htmlFor={inputId}>
            Where are you starting from?
          </label>
          <p className="nav__note">Location is off, so type an address or place in Chicago.</p>
          <div className="search__row">
            <input
              id={inputId}
              className="search__input"
              type="search"
              name="start"
              autoComplete="off"
              enterKeyHint="go"
              placeholder="Union Station"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className="button button--primary" disabled={lookup === 'searching'}>
              Get directions
            </button>
          </div>
        </form>
        {lookup === 'empty' && <p className="notice">No places in Chicago match that. Try a street address.</p>}
        {lookup === 'error' && <p className="notice">Unable to search places. Check your connection and try again.</p>}
        <button type="button" className="button button--quiet" onClick={onEnd}>
          Cancel
        </button>
      </section>
    );
  }

  if (nav.status === 'error') {
    return (
      <div className="notice notice--block" role="alert">
        <p>Unable to find a drive to {spotName(nav.target)}. Check your connection and try again.</p>
        <button
          type="button"
          className="button button--primary"
          onClick={() => onStartFrom(nav.target, nav.from, nav.fromLabel)}
        >
          Try again
        </button>
        <a className="button button--quiet" href={mapsLink(nav.target.anchor)} target="_blank" rel="noreferrer">
          Open in Google Maps
        </a>
      </div>
    );
  }

  const { route, target: goal } = nav;
  const steps = expanded ? route.steps : route.steps.slice(0, PREVIEW_STEPS);
  const other = target && target.group !== goal.group ? target : null;

  return (
    <section className="nav nav--card" aria-label="Directions">
      <p className="eyebrow">Driving from {nav.fromLabel}</p>
      <h2 className="nav__title">
        <span className="num">{formatDuration(route.seconds)}</span> · {formatDistance(route.metres)}
      </h2>
      <p className="nav__detail">
        Park on the {goal.side.toLowerCase()} side of {spotName(goal)}, then walk{' '}
        <span className="num">{goal.walkMin}</span> min to {venueName}.
      </p>

      <ol className="nav__steps">
        {steps.map((step, index) => (
          <li key={index} className="nav__step">
            <span>{step.text}</span>
            {step.metres >= 1 && <span className="nav__step-dist num">{formatDistance(step.metres)}</span>}
          </li>
        ))}
      </ol>
      {route.steps.length > PREVIEW_STEPS && (
        <button type="button" className="button button--quiet" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer steps' : `Show all ${route.steps.length} steps`}
        </button>
      )}

      <div className="nav__actions">
        <a className="button button--primary" href={mapsLink(goal.anchor, nav.from)} target="_blank" rel="noreferrer">
          Open in Google Maps
          <IconArrow />
        </a>
        <button type="button" className="button button--quiet" onClick={onEnd}>
          End route
        </button>
      </div>
      {other && (
        <button type="button" className="button button--quiet" onClick={() => onStartFrom(other, nav.from, nav.fromLabel)}>
          Reroute to {spotName(other)}
        </button>
      )}
    </section>
  );
}
