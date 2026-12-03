import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { IconClose, IconLocate } from './icons';
import { suggestPlaces, type PlaceScope } from './lib/places';
import type { Place } from './lib/types';

interface Props {
  label: string;
  placeholder: string;
  value: Place | null;
  scope: PlaceScope;
  /** Shown under the field, and announced, when the trip cannot go on without it. */
  error?: string;
  /** Offer "Use my location" as the first suggestion. */
  onLocate?: () => void;
  onPick: (place: Place | null) => void;
}

type Option = { kind: 'locate' } | { kind: 'place'; place: Place };

const MIN_CHARS = 2;
const DEBOUNCE_MS = 220;

/**
 * A type-ahead place search, built as an ARIA combobox: focus stays in the input while the
 * arrow keys move through suggestions, Enter picks one and Escape closes the list.
 */
export function PlaceField({ label, placeholder, value, scope, error, onLocate, onPick }: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const errorId = `${id}-error`;
  const [text, setText] = useState(value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [places, setPlaces] = useState<Place[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'empty' | 'error'>('idle');
  const [active, setActive] = useState(-1);
  const editing = useRef(false);

  // Follow the chosen place when it changes from outside, such as a tapped example.
  useEffect(() => {
    if (!editing.current) setText(value?.name ?? '');
  }, [value]);

  const query = text.trim();
  useEffect(() => {
    if (!open || query.length < MIN_CHARS || query === value?.name) {
      setPlaces([]);
      setStatus('idle');
      return;
    }
    const controller = new AbortController();
    setStatus('loading');
    const timer = setTimeout(() => {
      suggestPlaces(query, scope, controller.signal)
        .then((found) => {
          setPlaces(found);
          setStatus(found.length ? 'idle' : 'empty');
          setActive(-1);
        })
        .catch((err) => {
          if (err.name !== 'AbortError') setStatus('error');
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, scope, value?.name]);

  const options: Option[] = [
    ...(onLocate && value?.name !== 'Your location' ? [{ kind: 'locate' } as const] : []),
    ...places.map((place) => ({ kind: 'place', place }) as const),
  ];
  const showList = open && options.length > 0;

  const close = () => {
    editing.current = false;
    setOpen(false);
    setActive(-1);
  };

  const choose = (option: Option) => {
    close();
    if (option.kind === 'locate') {
      onLocate?.();
      return;
    }
    setText(option.place.name);
    onPick(option.place);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!options.length) return;
      setOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    } else if (event.key === 'Enter') {
      // Enter takes the highlighted suggestion, or the best match if none is highlighted.
      const option = options[active] ?? options.find((o) => o.kind === 'place');
      if (showList && option) {
        event.preventDefault();
        choose(option);
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setText(value?.name ?? '');
      close();
    }
  };

  const clear = () => {
    setText('');
    setPlaces([]);
    onPick(null);
  };

  const message =
    status === 'empty'
      ? `No places match “${query}”. Try a name or a street address.`
      : status === 'error'
        ? 'Unable to search places. Check your connection and try again.'
        : '';

  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="field__control">
        <input
          id={id}
          className="field__input"
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-option-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            editing.current = true;
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={(e) => {
            setOpen(true);
            e.target.select();
          }}
          onBlur={() => {
            setText(value?.name ?? '');
            close();
          }}
          onKeyDown={onKeyDown}
        />
        {text && (
          <button
            type="button"
            className="field__clear"
            aria-label={`Clear ${label.toLowerCase()}`}
            // Keep focus in the input so clearing does not close the keyboard on phones.
            onMouseDown={(e) => e.preventDefault()}
            onClick={clear}
          >
            <IconClose />
          </button>
        )}
      </div>

      <ul className="suggestions" id={listId} role="listbox" aria-label={`${label} suggestions`} hidden={!showList}>
        {options.map((option, i) => (
          <li
            key={option.kind === 'locate' ? 'locate' : option.place.center.join(',')}
            id={`${id}-option-${i}`}
            className="suggestion"
            role="option"
            aria-selected={i === active}
            // mousedown fires before blur; preventing it keeps the list open for the click.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(option)}
          >
            {option.kind === 'locate' ? (
              <>
                <IconLocate />
                <span className="suggestion__name">Use my location</span>
              </>
            ) : (
              <span className="suggestion__text">
                <span className="suggestion__name">{option.place.name}</span>
                {option.place.detail && <span className="suggestion__detail">{option.place.detail}</span>}
              </span>
            )}
          </li>
        ))}
      </ul>

      {open && message && <p className="field__hint">{message}</p>}
      {error && (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      )}
      <p className="visually-hidden" role="status">
        {showList && places.length ? `${places.length} suggestions. Use the arrow keys to choose.` : open ? message : ''}
      </p>
    </div>
  );
}
