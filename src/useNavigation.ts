import { useCallback, useRef, useState } from 'react';
import { currentPosition, driveRoute, type Route } from './lib/navigation';
import type { LngLat, Spot } from './lib/types';

export type Nav =
  | { status: 'idle' }
  | { status: 'locating'; target: Spot }
  | { status: 'routing'; target: Spot }
  /** Location is blocked or unavailable, so the driver has to type a starting point. */
  | { status: 'needs-start'; target: Spot }
  | { status: 'ready'; target: Spot; from: LngLat; fromLabel: string; route: Route }
  | { status: 'error'; target: Spot; from: LngLat; fromLabel: string };

/** Driving directions to a parking spot: from the device's location, or from a typed start. */
export function useNavigation() {
  const [nav, setNav] = useState<Nav>({ status: 'idle' });
  const request = useRef(0);

  const route = useCallback(async (id: number, target: Spot, from: LngLat, fromLabel: string) => {
    setNav({ status: 'routing', target });
    try {
      const found = await driveRoute(from, target.anchor);
      if (id === request.current) setNav({ status: 'ready', target, from, fromLabel, route: found });
    } catch (error) {
      console.error(error);
      if (id === request.current) setNav({ status: 'error', target, from, fromLabel });
    }
  }, []);

  /** Route from the device's location, asking for a typed start if location is off. */
  const start = useCallback(
    async (target: Spot) => {
      const id = ++request.current;
      setNav({ status: 'locating', target });
      let from: LngLat;
      try {
        from = await currentPosition();
      } catch {
        if (id === request.current) setNav({ status: 'needs-start', target });
        return;
      }
      if (id === request.current) await route(id, target, from, 'your location');
    },
    [route],
  );

  /** Route from a known point, such as a searched address. */
  const startFrom = useCallback(
    (target: Spot, from: LngLat, fromLabel: string) => route(++request.current, target, from, fromLabel),
    [route],
  );

  const clear = useCallback(() => {
    request.current++;
    setNav({ status: 'idle' });
  }, []);

  return { nav, start, startFrom, clear };
}
