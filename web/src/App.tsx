import { useCallback, useMemo, useRef, useState } from 'react';
import { MapView } from './MapView';
import { Panel } from './Panel';
import { planTrip, SPOT_OPTIONS, type TripFound } from './lib/backend';
import { loadArea, toSpots } from './lib/parking';
import { locateMe } from './lib/places';
import { fetchRoute, fromBackend, type Mode, type Route } from './lib/route';
import type { Area, Kind, LngLat, Place, Stage } from './lib/types';

export type LoadState = 'idle' | 'loading' | 'ready' | 'error';

export type RouteState = { status: 'idle' | 'loading' | 'error' } | { status: 'ready'; route: Route };

const areas = new Map<string, Area>();
const routes = new Map<string, Route>();

async function fetchArea(place: Place): Promise<Area> {
  const key = place.center.join(',');
  const hit = areas.get(key);
  if (hit) return hit;
  const area = await loadArea(place.name, place.center);
  areas.set(key, area);
  return area;
}

const latLng = (p: LngLat) => ({ lat: p[1], lng: p[0] });

/**
 * The backend's trip planner: it compares nearby free spots by real walking distance and
 * returns the best one with the drive to it and the walk from it.
 */
async function plan(from: LngLat, to: LngLat): Promise<TripFound | null> {
  try {
    const trip = await planTrip(latLng(from), latLng(to), SPOT_OPTIONS);
    return trip.ok ? trip : null;
  } catch (error) {
    console.error(error);
    return null;
  }
}

async function cachedRoute(mode: Mode, from: LngLat, to: LngLat, name: string): Promise<Route> {
  const key = `${mode}|${from}|${to}`;
  const hit = routes.get(key);
  if (hit) return hit;
  const route = await fetchRoute(mode, from, to, name);
  routes.set(key, route);
  return route;
}

export function App() {
  const [origin, setOrigin] = useState<Place | null>(null);
  const [originError, setOriginError] = useState('');
  const [destination, setDestination] = useState<Place | null>(null);
  const [area, setArea] = useState<Area | null>(null);
  const [load, setLoad] = useState<LoadState>('idle');
  const [hidden, setHidden] = useState<Set<Kind>>(new Set());
  const [focusGroup, setFocusGroup] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>('choose');
  const [routeState, setRouteState] = useState<RouteState>({ status: 'idle' });
  /** The planner's pick for this destination; its spot is the one the panel recommends. */
  const [trip, setTrip] = useState<TripFound | null>(null);
  const request = useRef(0);

  const spots = useMemo(() => (area && load === 'ready' ? toSpots(area) : []), [area, load]);
  const focus = useMemo(() => spots.find((s) => s.group === focusGroup) ?? null, [spots, focusGroup]);

  const goTo = useCallback((place: Place | null) => {
    const id = ++request.current;
    setDestination(place);
    setFocusGroup(null);
    setStage('choose');
    setRouteState({ status: 'idle' });
    setTrip(null);
    if (!place) {
      setArea(null);
      setLoad('idle');
      return;
    }
    setLoad('loading');
    // No start is needed to pick a spot: the planner ranks spots by the walk, not the drive.
    Promise.all([fetchArea(place), plan(place.center, place.center)])
      .then(([loaded, planned]) => {
        if (id !== request.current) return;
        setTrip(planned);
        setArea(loaded);
        setLoad('ready');
      })
      .catch((error) => {
        if (id !== request.current) return;
        console.error(error);
        setLoad('error');
      });
  }, []);

  const pickOrigin = useCallback((place: Place | null) => {
    setOrigin(place);
    setOriginError('');
  }, []);

  const useMyLocation = useCallback(async (): Promise<Place | null> => {
    try {
      const here = await locateMe();
      pickOrigin(here);
      return here;
    } catch {
      setOriginError('Unable to find your location. Enter a starting address.');
      return null;
    }
  }, [pickOrigin]);

  const showRoute = useCallback(async (next: Stage, find: () => Promise<Route>) => {
    const id = ++request.current;
    setStage(next);
    setRouteState({ status: 'loading' });
    try {
      const route = await find();
      if (id === request.current) setRouteState({ status: 'ready', route });
    } catch (error) {
      console.error(error);
      if (id === request.current) setRouteState({ status: 'error' });
    }
  }, []);

  /** Leg one: from where the trip starts to the chosen block. */
  const drive = useCallback(async () => {
    if (!focus) return;
    const from = origin ?? (await useMyLocation());
    if (!from) return;
    showRoute('drive', async () => {
      // For the recommended spot, the planner returns the whole trip in one call.
      if (destination && focus.group === trip?.spot.id) {
        const planned = await plan(from.center, destination.center);
        if (planned?.spot.id === focus.group) {
          setTrip(planned);
          return fromBackend(planned.drive);
        }
      }
      return cachedRoute('car', from.center, focus.anchor, `${focus.block} ${focus.street}`);
    });
  }, [focus, origin, destination, trip, useMyLocation, showRoute]);

  /** Leg two: from the parked car to the door. */
  const walk = useCallback(() => {
    if (!focus || !destination) return;
    showRoute('walk', async () =>
      focus.group === trip?.spot.id
        ? fromBackend(trip.walk)
        : cachedRoute('foot', focus.anchor, destination.center, destination.name),
    );
  }, [focus, destination, trip, showRoute]);

  const backToChoose = useCallback(() => {
    request.current++;
    setStage('choose');
    setRouteState({ status: 'idle' });
  }, []);

  const arrive = useCallback(() => {
    setStage('arrived');
    setRouteState({ status: 'idle' });
  }, []);

  const restart = useCallback(() => {
    goTo(null);
    pickOrigin(null);
  }, [goTo, pickOrigin]);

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

  const retryRoute = stage === 'drive' ? drive : walk;

  return (
    <div className="app">
      <MapView
        area={load === 'ready' ? area : null}
        hidden={hidden}
        focus={focus}
        stage={stage}
        origin={origin}
        route={routeState.status === 'ready' ? routeState.route : null}
        onSelect={stage === 'choose' ? select : undefined}
      />
      <Panel
        origin={origin}
        originError={originError}
        destination={destination}
        load={load}
        spots={spots}
        hidden={hidden}
        focus={focus}
        recommended={trip?.spot.id ?? null}
        stage={stage}
        routeState={routeState}
        onPickOrigin={pickOrigin}
        onLocate={useMyLocation}
        onPickDestination={goTo}
        onRetryLoad={() => goTo(destination)}
        onToggleKind={toggleKind}
        onSelect={select}
        onDrive={drive}
        onWalk={walk}
        onArrive={arrive}
        onBackToChoose={backToChoose}
        onBackToDrive={drive}
        onRetryRoute={retryRoute}
        onRestart={restart}
      />
    </div>
  );
}
