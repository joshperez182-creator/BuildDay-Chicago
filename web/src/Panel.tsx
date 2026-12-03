import { useId, useState, type FormEvent } from 'react';
import type { LoadState, TripState } from './App';
import { IconArrow, IconSearch, KindIcon } from './icons';
import { blocks, KIND_LABEL, KIND_NOTE } from './lib/copy';
import { KINDS } from './lib/theme';
import { searchPlaces, VENUES } from './lib/venues';
import type { Kind, Spot, Venue } from './lib/types';

interface Props {
  venue: Venue;
  state: LoadState;
  spots: Spot[];
  hidden: Set<Kind>;
  focusGroup: string | null;
  trip: TripState;
  onPlan: (start: string) => void;
  onClearTrip: () => void;
  onLoad: (venue: Venue) => void;
  onRetry: () => void;
  onToggleKind: (kind: Kind) => void;
  onSelect: (group: string) => void;
}

type Search =
  | { status: 'idle' }
  | { status: 'searching' }
  | { status: 'results'; places: Venue[] }
  | { status: 'empty'; text: string }
  | { status: 'error' };

const PREVIEW_ROWS = 3;

export function Panel({
  venue,
  state,
  spots,
  hidden,
  focusGroup,
  trip,
  onPlan,
  onClearTrip,
  onLoad,
  onRetry,
  onToggleKind,
  onSelect,
}: Props) {
  const inputId = useId();
  const [text, setText] = useState('');
  const [search, setSearch] = useState<Search>({ status: 'idle' });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const query = text.trim();
    if (!query) return;
    setSearch({ status: 'searching' });
    try {
      const places = await searchPlaces(query);
      setSearch(places.length ? { status: 'results', places } : { status: 'empty', text: query });
    } catch {
      setSearch({ status: 'error' });
    }
  };

  const pick = (place: Venue) => {
    setSearch({ status: 'idle' });
    setText('');
    onLoad(place);
  };

  const byKind = (kind: Kind) => spots.filter((s) => s.kind === kind);
  const best = byKind('free')[0] ?? byKind('metered')[0];

  const status =
    state === 'loading'
      ? `Finding parking near ${venue.name}`
      : state === 'error'
        ? ''
        : `Parking near ${venue.name}: ${KINDS.map((k) => `${blocks(byKind(k).length)} ${KIND_LABEL[k].toLowerCase()}`).join(', ')}.`;

  return (
    <aside className="panel" aria-label="Find parking">
      <div className="panel__scroll">
        <header className="panel__header">
          <p className="eyebrow">Curbside · Chicago</p>
          <h1 className="title">Park near the show</h1>
        </header>

        <form className="search" onSubmit={submit} role="search">
          <label className="search__label" htmlFor={inputId}>
            Where are you headed?
          </label>
          <div className="search__row">
            <input
              id={inputId}
              className="search__input"
              type="search"
              name="destination"
              autoComplete="off"
              enterKeyHint="search"
              placeholder="Aragon Ballroom"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className="button button--primary">
              <IconSearch />
              Find parking
            </button>
          </div>
        </form>

        {search.status === 'results' && (
          <ul className="places" aria-label="Matching places">
            {search.places.map((place) => (
              <li key={place.center.join(',')}>
                <button type="button" className="place" onClick={() => pick(place)}>
                  <span className="place__name">{place.name}</span>
                  {place.detail && <span className="place__detail">{place.detail}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {search.status === 'empty' && (
          <p className="notice">No places in Chicago match “{search.text}”. Try a venue name or a street address.</p>
        )}
        {search.status === 'error' && (
          <p className="notice">Unable to search places. Check your connection and try again.</p>
        )}

        {search.status !== 'results' && (
          <div className="chips" role="group" aria-label="Popular venues">
            {VENUES.map((v) => (
              <button
                key={v.name}
                type="button"
                className="chip"
                aria-pressed={v.name === venue.name}
                onClick={() => pick(v)}
              >
                {v.name}
              </button>
            ))}
          </div>
        )}

        {/* Rendered empty first so screen readers announce each update. */}
        <p className="visually-hidden" role="status">
          {search.status === 'searching' ? 'Searching places' : status}
        </p>

        {state === 'loading' && (
          <div className="loading" aria-hidden="true">
            <p className="loading__text">Finding parking near {venue.name}…</p>
            <div className="loading__bar" />
          </div>
        )}

        {state === 'error' && (
          <div className="notice notice--block" role="alert">
            <p>Unable to load parking near {venue.name}. Check your connection and try again.</p>
            <button type="button" className="button button--primary" onClick={onRetry}>
              Try again
            </button>
          </div>
        )}

        {state === 'ready' && best && (
          <section className="best" aria-labelledby="best-title">
            <p className="eyebrow">{best.kind === 'free' ? 'Closest free parking' : 'No free parking nearby · closest metered'}</p>
            <h2 className="best__title" id="best-title">
              {best.block} {best.street}
            </h2>
            <p className="best__detail">
              {best.side} side of the street. <span className="num">{best.walkMin}</span> min walk to {venue.name}.
            </p>
            <button
              type="button"
              className="button button--primary"
              aria-pressed={focusGroup === best.group}
              onClick={() => onSelect(best.group)}
            >
              Show on map
              <IconArrow />
            </button>
          </section>
        )}

        {state === 'ready' && <TripSection key={venue.name} venue={venue} trip={trip} onPlan={onPlan} onClear={onClearTrip} />}

        {state === 'ready' && !best && (
          <p className="notice notice--block">
            No street parking on record within a 10 min walk of {venue.name}. Try a nearby address.
          </p>
        )}

        {state === 'ready' &&
          best &&
          KINDS.map((kind) => (
            <KindSection
              key={`${venue.name}-${kind}`}
              kind={kind}
              spots={byKind(kind)}
              shown={!hidden.has(kind)}
              focusGroup={focusGroup}
              onToggle={() => onToggleKind(kind)}
              onSelect={onSelect}
            />
          ))}

        <footer className="panel__footer">
          <p>
            Streets and permit zones come from the City of Chicago. Meter locations are a 2019 snapshot. Check posted
            signs before you park. Map © OpenStreetMap, OpenMapTiles and OpenFreeMap.
          </p>
        </footer>
      </div>
    </aside>
  );
}

interface TripProps {
  venue: Venue;
  trip: TripState;
  onPlan: (start: string) => void;
  onClear: () => void;
}

/** Ask where the driver starts, then show the drive to the parking spot and the walk to the door. */
function TripSection({ venue, trip, onPlan, onClear }: TripProps) {
  const inputId = useId();
  const [start, setStart] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = start.trim();
    if (text) onPlan(text);
  };

  return (
    <section className="trip" aria-label="Directions">
      <form className="search" onSubmit={submit}>
        <label className="search__label" htmlFor={inputId}>
          Where are you driving from?
        </label>
        <div className="search__row">
          <input
            id={inputId}
            className="search__input"
            type="text"
            name="origin"
            autoComplete="off"
            enterKeyHint="go"
            placeholder="233 S Wacker Dr"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
          <button type="submit" className="button button--primary" disabled={trip.status === 'planning'}>
            Get directions
            <IconArrow />
          </button>
        </div>
      </form>

      <p className="visually-hidden" role="status">
        {trip.status === 'planning' ? 'Planning your trip' : trip.status === 'ready' ? 'Directions ready' : ''}
      </p>

      {trip.status === 'planning' && (
        <div className="loading" aria-hidden="true">
          <p className="loading__text">Planning your trip…</p>
          <div className="loading__bar" />
        </div>
      )}

      {trip.status === 'failed' && (
        <p className="notice" role="alert">
          {trip.message}
        </p>
      )}

      {trip.status === 'ready' && (
        <div className="trip__card">
          <p className="eyebrow">Drive, park, walk</p>
          <h2 className="trip__title">Park on {trip.trip.spot.name}</h2>
          <p className="trip__summary">
            <span className="num">{trip.trip.drive.minutes}</span> min drive ({trip.trip.drive.distance}), then a{' '}
            <span className="num">{trip.trip.walk.minutes}</span> min walk ({trip.trip.walk.distance}) to {venue.name}.
          </p>
          {trip.trip.spot.warnings.length > 0 && (
            <ul className="trip__warnings">
              {trip.trip.spot.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          <h3 className="trip__heading">Drive</h3>
          <ol className="trip__steps">
            {trip.trip.drive.steps.map((step, i) => (
              <li key={i}>{step.text}</li>
            ))}
          </ol>
          <h3 className="trip__heading">Walk</h3>
          <ol className="trip__steps">
            {trip.trip.walk.steps.map((step, i) => (
              <li key={i}>{step.text}</li>
            ))}
          </ol>
          <p className="trip__note">
            Drive time assumes clear roads. The spot has no permit zone or meter on record; check posted signs.
          </p>
          <button type="button" className="button button--quiet" onClick={onClear}>
            Clear route
          </button>
        </div>
      )}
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
                  <span className="spot__name">
                    {spot.block} {spot.street}
                  </span>
                  <span className="spot__detail">
                    {spot.side} side{spot.zone ? ` · Zone ${spot.zone}` : ''}
                  </span>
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
