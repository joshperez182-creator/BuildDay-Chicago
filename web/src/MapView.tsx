import { useEffect, useMemo, useRef, useState } from 'react';
import { LngLatBounds, Map as MapLibreMap, Marker, setWorkerUrl } from 'maplibre-gl';
// MapLibre 6 finds its worker next to its own file, which a bundler moves. Hand it the bundled URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ArcLayer, IconLayer, PathLayer, PolygonLayer } from '@deck.gl/layers';
import { PathStyleExtension } from '@deck.gl/extensions';
import { circle, fromLocal, metresForWalk } from './lib/geo';
import { badgeIcon, badgeOpacity, badgeSize, toBadges, type Badge } from './lib/badges';
import { mapStyle } from './lib/mapStyle';
import { carLayers, metresPerPixel, pointAt, toTrack, walkerLayers } from './lib/mover';
import type { Route } from './lib/route';
import { KINDS, kindStyle, palette } from './lib/theme';
import type { Area, Building, Curb, Kind, LngLat, Place, Spot, Stage } from './lib/types';
import { KIND_LABEL } from './lib/copy';
import { IconMinus, IconPause, IconPlay, IconPlus, IconTarget } from './icons';

interface Props {
  area: Area | null;
  hidden: Set<Kind>;
  /** The chosen block face; drawn brighter, and the only curb left once the trip starts. */
  focus: Spot | null;
  stage: Stage;
  origin: Place | null;
  route: Route | null;
  /** Absent once the trip is under way, when curbs are no longer choices. */
  onSelect?: (group: string) => void;
}

setWorkerUrl(workerUrl);

const CHICAGO = { center: [-87.66, 41.9] as LngLat, zoom: 11.2, pitch: 0, bearing: 0 };
const VIEW = { zoom: 15.6, pitch: 56, bearing: -18 };
/** The drive is watched from just behind the car: close, steep and facing the way it is heading. */
const CHASE = { zoom: 17.2, pitch: 72 };
const dash = new PathStyleExtension({ dash: true });

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ms = (duration: number) => (reducedMotion() ? 0 : duration);

/** Keep the subject clear of the panel, which covers the left edge or the bottom half. */
function viewPadding(margin = 0) {
  const wide = window.matchMedia('(min-width: 760px)').matches;
  return {
    left: (wide ? 440 : 0) + margin,
    top: margin,
    right: margin,
    bottom: (wide ? 0 : Math.round(window.innerHeight * 0.5)) + margin,
  };
}

function pill(className: string) {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

export function MapView({ area, hidden, focus, stage, origin, route, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const overlay = useRef<MapboxOverlay | null>(null);
  const markers = useRef<{ destination: Marker; focus: Marker; origin: Marker } | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const underway = stage !== 'choose';

  useEffect(() => {
    const m = new MapLibreMap({
      container: container.current!,
      style: mapStyle,
      ...CHICAGO,
      maxPitch: 75,
      minZoom: 9,
      // Credits live in the panel footer instead of a badge on the map.
      attributionControl: false,
    });
    const deck = new MapboxOverlay({
      interleaved: false,
      layers: [],
      getTooltip: ({ object }) => {
        const curb = object as Curb | undefined;
        if (!curb?.kind) return null;
        return {
          className: 'map-tip',
          html: `<strong>${curb.block ? `${curb.block} ` : ''}${curb.street}</strong><span>${KIND_LABEL[curb.kind]} · ${curb.side}</span>`,
          // deck.gl ships dark inline defaults; clear them so .map-tip in styles.css applies.
          style: { background: '', color: '', padding: '', fontSize: '' },
        };
      },
    });
    m.addControl(deck);
    map.current = m;
    overlay.current = deck;
    markers.current = {
      destination: new Marker({ element: pill('map-pin map-pin--venue'), anchor: 'bottom', offset: [0, -44] }),
      focus: new Marker({ element: pill('map-pin'), anchor: 'bottom', offset: [0, -14] }),
      origin: new Marker({ element: pill('map-pin'), anchor: 'bottom', offset: [0, -8] }),
    };
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // Pins: the destination, the chosen spot and, while driving, where the trip started.
  useEffect(() => {
    const m = map.current;
    const pins = markers.current;
    if (!m || !pins) return;

    if (area) {
      pins.destination.getElement().textContent = area.name;
      pins.destination.setLngLat(area.center).addTo(m);
    } else pins.destination.remove();

    if (area && focus) {
      pins.focus.getElement().textContent =
        stage === 'choose' ? `${focus.walkMin} min walk` : stage === 'drive' ? 'Park here' : 'Your car';
      pins.focus.setLngLat(focus.anchor).addTo(m);
    } else pins.focus.remove();

    if (stage === 'drive' && origin && route) {
      pins.origin.getElement().textContent = 'Start';
      pins.origin.setLngLat(route.path[0]).addTo(m);
    } else pins.origin.remove();
  }, [area, focus, stage, origin, route]);

  // Camera: frame whatever the current stage is about.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!area) {
      m.easeTo({ ...CHICAGO, padding: viewPadding(), duration: ms(900) });
      return;
    }
    const fit = (points: LngLat[], pitch: number, maxZoom: number) => {
      const bounds = points.reduce((b, p) => b.extend(p), new LngLatBounds(points[0], points[0]));
      // On a small screen a long route may not fit beside the panel; give up margin before giving up the fit.
      const padding = [viewPadding(64), viewPadding(16), 16].find((pad) => m.cameraForBounds(bounds, { padding: pad }));
      m.fitBounds(bounds, { padding: padding ?? 0, maxZoom, pitch, bearing: pitch ? VIEW.bearing : 0, duration: ms(1100) });
    };

    if (stage === 'drive' || stage === 'walk') {
      // Wait for the route so the camera moves once, not twice.
      if (!route) return;
      // The drive is framed wide and shallow; the walk drops back into the 3D block.
      if (stage === 'drive') fit(route.path, 40, 15.5);
      else fit(route.path, VIEW.pitch, 17);
    } else if (focus && stage === 'choose') {
      fit([area.center, focus.anchor], VIEW.pitch, 16.3);
    } else {
      const camera = { center: area.center, ...VIEW, padding: viewPadding() };
      if (reducedMotion()) m.jumpTo(camera);
      else m.flyTo({ ...camera, duration: 1600, essential: false });
    }
  }, [area, focus, stage, route]);

  const rings = useMemo(
    () => (area ? [5, 10].map((min) => ({ min, path: circle(area.center, metresForWalk(min)) })) : []),
    [area],
  );
  const badges = useMemo(() => (area ? toBadges(area) : []), [area]);

  const baseLayers = useMemo(() => {
    if (!area) return [];
    const focused = focus ? area.curbs.filter((c) => c.group === focus.group) : [];
    // Once a spot is chosen and the trip starts, the other curbs are no longer options.
    const curbsOf = (kind: Kind) => (underway ? focused : area.curbs).filter((c) => c.kind === kind);
    const shown = (kind: Kind) => underway || !hidden.has(kind);

    const layers = [
      new PathLayer<{ min: number; path: LngLat[] }>({
        id: 'walk-rings',
        data: rings,
        visible: !underway,
        getPath: (d) => d.path,
        getColor: [...palette.white, 46],
        getWidth: 1.5,
        widthUnits: 'pixels',
      }),
      new PolygonLayer<Building>({
        id: 'buildings',
        data: area.buildings,
        getPolygon: (d) => d.polygon,
        extruded: true,
        getElevation: (d) => d.height,
        getFillColor: (d) => (d.venue ? palette.magenta : palette.building),
        material: { ambient: 0.55, diffuse: 0.6, shininess: 6 },
      }),
      // A white underlay makes the chosen block face read as selected without changing its colour.
      new PathLayer<Curb>({
        id: 'focus-halo',
        data: focused,
        getPath: (d) => d.path,
        getColor: [...palette.white, 255],
        getWidth: (d) => kindStyle[d.kind].width + 7,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      // A soft glow under free parking only: the one thing on the map that lights up.
      ...KINDS.filter((kind) => kindStyle[kind].glow).map((kind) => {
        const style = kindStyle[kind];
        return new PathLayer<Curb>({
          id: `glow-${kind}`,
          data: curbsOf(kind),
          visible: shown(kind),
          getPath: (d) => d.path,
          getColor: [...style.color, style.glow!.alpha],
          getWidth: style.glow!.width,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
        });
      }),
      // Drawn least-wanted first so free parking always sits on top.
      ...[...KINDS].reverse().map((kind) => {
        const style = kindStyle[kind];
        return new PathLayer<Curb>({
          id: `curbs-${kind}`,
          data: curbsOf(kind),
          visible: shown(kind),
          getPath: (d) => d.path,
          getColor: [...style.color, style.alpha],
          getWidth: style.width,
          widthUnits: 'pixels',
          widthMinPixels: 1.5,
          capRounded: !style.dash,
          jointRounded: true,
          pickable: !underway,
          autoHighlight: true,
          highlightColor: [...palette.white, 255],
          onClick: ({ object }) => object && onSelectRef.current?.(object.group),
          ...(style.dash ? { extensions: [dash], getDashArray: style.dash, dashJustified: true } : {}),
        });
      }),
      // The route: solid for the drive, dotted for the walk, as road maps draw them.
      new PathLayer<Route>({
        id: `route-${route?.mode ?? 'none'}`,
        data: route && underway ? [route] : [],
        getPath: (d) => d.path,
        getColor: [...palette.white, 255],
        getWidth: 6,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        parameters: { depthCompare: 'always' },
        ...(route?.mode === 'foot' ? { extensions: [dash], getDashArray: [0.1, 2.2], dashJustified: true } : {}),
      }),
      // Badges are labels, so they stay readable in front of the buildings.
      ...[...KINDS].reverse().map(
        (kind) =>
          new IconLayer<Badge>({
            id: `badges-${kind}`,
            data: badges.filter((b) => b.kind === kind),
            visible: !underway && !hidden.has(kind),
            getPosition: (d) => d.position,
            getIcon: () => badgeIcon[kind],
            getSize: badgeSize[kind],
            opacity: badgeOpacity[kind],
            sizeUnits: 'pixels',
            parameters: { depthCompare: 'always' },
          }),
      ),
      new ArcLayer<Spot>({
        id: 'walk-arc',
        data: focus && stage === 'choose' ? [focus] : [],
        getSourcePosition: (d) => d.anchor,
        getTargetPosition: () => area.center,
        getSourceColor: [...palette.white, 255],
        getTargetColor: [...palette.magenta, 255],
        getWidth: 2.5,
        getHeight: 0.45,
      }),
    ];
    return layers;
  }, [area, hidden, focus, rings, badges, route, underway, stage]);

  // The traveller: a car on the drive, a walker on the walk, looping along the route.
  const [playing, setPlaying] = useState(true);
  const track = useMemo(() => (route && (stage === 'drive' || stage === 'walk') ? toTrack(route.path) : null), [route, stage]);
  const canAnimate = Boolean(track) && !reducedMotion();
  // On the drive the camera rides behind the car until the map is moved by hand.
  const [follow, setFollow] = useState(true);
  const elapsed = useRef(0);
  useEffect(() => {
    elapsed.current = 0;
    setFollow(true);
  }, [track]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const release = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) setFollow(false);
    };
    m.on('movestart', release);
    return () => void m.off('movestart', release);
  }, []);

  useEffect(() => {
    const deck = overlay.current;
    const m = map.current;
    if (!deck || !m) return;
    if (!track || !route) {
      deck.setProps({ layers: baseLayers });
      return;
    }
    // A long drive gets more time, so the street does not blur past at driver level.
    const LOOP_S = route.mode === 'car' ? Math.min(48, Math.max(14, track.length / 260)) : 10;
    const HOLD_S = 1.2;
    const chase = route.mode === 'car' && follow && canAnimate && playing;
    const progress = (seconds: number) => Math.min(1, (seconds % (LOOP_S + HOLD_S)) / LOOP_S);
    // From behind the car, the route steps back to a quiet lilac guide so the white car leads the view.
    const scene = chase
      ? baseLayers.map((layer) =>
          layer.id.startsWith('route-') ? layer.clone({ getColor: [...palette.lilac, 150], getWidth: 4 }) : layer,
        )
      : baseLayers;
    const draw = (seconds: number) => {
      const t = progress(seconds);
      // The car is sized in screen pixels; from behind it is drawn larger, as the subject of the view.
      const mpp = metresPerPixel(m.getZoom(), track.origin[1]) * (chase ? 3.4 : 1);
      const mover = route.mode === 'car' ? carLayers(track, t, mpp) : walkerLayers(track, t, mpp, canAnimate && playing);
      deck.setProps({ layers: [...scene, ...mover] });
    };

    // With reduced motion the traveller waits at the start; when paused it holds its place.
    if (!canAnimate || !playing) {
      const at = canAnimate ? elapsed.current : 0;
      draw(at);
      const redraw = () => draw(at);
      m.on('zoom', redraw);
      return () => void m.off('zoom', redraw);
    }

    const wide = window.matchMedia('(min-width: 760px)').matches;
    // Extra room above keeps the car low in the frame, with the road ahead of it.
    const padding = { ...viewPadding(), top: Math.round(window.innerHeight * (wide ? 0.4 : 0.15)) };
    const poseAt = (seconds: number) => {
      const { xy, heading } = pointAt(track, progress(seconds));
      return { center: fromLocal(xy, track.origin), bearing: 90 - (heading * 180) / Math.PI };
    };

    const base = elapsed.current;
    let lead = 0;
    let bearing = 0;
    if (chase) {
      // Settle in behind the car before it pulls away.
      const pose = poseAt(base);
      bearing = pose.bearing;
      lead = base === 0 ? 1300 : 500;
      m.easeTo({ ...pose, ...CHASE, padding, duration: lead });
    }
    let frame = 0;
    const startAt = performance.now() + lead;
    let last = startAt;
    const tick = (now: number) => {
      const seconds = base + Math.max(0, now - startAt) / 1000;
      elapsed.current = seconds;
      draw(seconds);
      if (chase && now >= startAt) {
        const pose = poseAt(seconds);
        // Turn the camera toward the car's heading the short way round, a little each frame.
        const turn = ((pose.bearing - bearing + 540) % 360) - 180;
        const restarted = progress(seconds) === 0;
        bearing += restarted ? turn : turn * Math.min(1, ((now - last) / 1000) * 4);
        m.jumpTo({ center: pose.center, bearing, ...CHASE, padding });
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [baseLayers, track, route, playing, canAnimate, follow]);

  const recenter = () => {
    const m = map.current;
    if (!m) return;
    if (route && stage === 'drive' && canAnimate && playing && !follow) {
      // Back behind the car.
      setFollow(true);
    } else if (route && (stage === 'drive' || stage === 'walk')) {
      const bounds = route.path.reduce((b, p) => b.extend(p), new LngLatBounds(route.path[0], route.path[0]));
      m.fitBounds(bounds, { padding: viewPadding(96), maxZoom: 17, duration: ms(700) });
    } else if (area) m.easeTo({ center: area.center, ...VIEW, padding: viewPadding(), duration: ms(700) });
    else m.easeTo({ ...CHICAGO, padding: viewPadding(), duration: ms(700) });
  };
  const zoom = (delta: number) => map.current?.easeTo({ zoom: map.current.getZoom() + delta, duration: ms(250) });

  return (
    <section className="map" aria-label="3D map of street parking">
      <div ref={container} className="map__canvas" />
      <div className="map__controls">
        <button type="button" className="icon-button" aria-label="Zoom in" onClick={() => zoom(0.75)}>
          <IconPlus />
        </button>
        <button type="button" className="icon-button" aria-label="Zoom out" onClick={() => zoom(-0.75)}>
          <IconMinus />
        </button>
        <button type="button" className="icon-button" aria-label="Recenter map" onClick={recenter}>
          <IconTarget />
        </button>
        {canAnimate && (
          <button
            type="button"
            className="icon-button"
            aria-label={playing ? 'Pause route animation' : 'Play route animation'}
            onClick={() => setPlaying(!playing)}
          >
            {playing ? <IconPause /> : <IconPlay />}
          </button>
        )}
      </div>
    </section>
  );
}
