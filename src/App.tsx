import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapView } from './MapView';
import { Panel } from './Panel';
import { loadArea, toSpots } from './lib/parking';
import { VENUES } from './lib/venues';
import { useNavigation } from './useNavigation';
import type { Area, Kind, Spot, Venue } from './lib/types';

export type LoadState = 'loading' | 'ready' | 'error';

const cache = new Map<string, Area>();

async function fetchArea(venue: Venue): Promise<Area> {
  const key = venue.center.join(',');
  const hit = cache.get(key);
  if (hit) return hit;
  let area: Area;
  if (venue.snapshot) {
    const res = await fetch(venue.snapshot);
    if (!res.ok) throw new Error(`Snapshot responded ${res.status}`);
    area = await res.json();
  } else {
    area = await loadArea(venue.name, venue.center);
  }
  cache.set(key, area);
  return area;
}

export function App() {
  const [venue, setVenue] = useState<Venue>(VENUES[0]);
  const [area, setArea] = useState<Area | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [hidden, setHidden] = useState<Set<Kind>>(new Set());
  const [focusGroup, setFocusGroup] = useState<string | null>(null);
  const request = useRef(0);
  const { nav, start, startFrom, clear } = useNavigation();

  const load = useCallback((next: Venue) => {
    const id = ++request.current;
    clear();
    setVenue(next);
    setState('loading');
    setFocusGroup(null);
    fetchArea(next)
      .then((loaded) => {
        if (id !== request.current) return;
        setArea(loaded);
        setState('ready');
      })
      .catch((error) => {
        if (id !== request.current) return;
        console.error(error);
        setState('error');
      });
  }, [clear]);

  useEffect(() => load(VENUES[0]), [load]);

  const spots = useMemo(() => (area ? toSpots(area) : []), [area]);
  const focus = useMemo(() => spots.find((s) => s.group === focusGroup) ?? null, [spots, focusGroup]);

  const toggleKind = useCallback((kind: Kind) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }, []);

  // Selecting the focused block face again clears it.
  const select = useCallback((group: string) => setFocusGroup((current) => (current === group ? null : group)), []);

  // Asking for directions also focuses the block face, so the map shows where the drive ends.
  const navigate = useCallback(
    (spot: Spot) => {
      setFocusGroup(spot.group);
      start(spot);
    },
    [start],
  );

  return (
    <div className="app">
      <MapView
        area={area}
        hidden={hidden}
        focus={focus}
        route={nav.status === 'ready' ? nav.route : null}
        onSelect={select}
      />
      <Panel
        venue={venue}
        state={state}
        spots={state === 'ready' ? spots : []}
        hidden={hidden}
        focusGroup={focusGroup}
        onLoad={load}
        onRetry={() => load(venue)}
        onToggleKind={toggleKind}
        onSelect={select}
        nav={nav}
        onNavigate={navigate}
        onNavigateFrom={startFrom}
        onEndNavigation={clear}
      />
    </div>
  );
}
