import { useEffect, useMemo, useRef } from 'react';
import { LngLatBounds, Map as MapLibreMap, Marker, setWorkerUrl } from 'maplibre-gl';
// MapLibre 6 finds its worker next to its own file, which a bundler moves. Hand it the bundled URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ArcLayer, IconLayer, PathLayer, PolygonLayer } from '@deck.gl/layers';
import { PathStyleExtension } from '@deck.gl/extensions';
import { circle, metresForWalk } from './lib/geo';
import { badgeIcon, badgeOpacity, badgeSize, toBadges, type Badge } from './lib/badges';
import { mapStyle } from './lib/mapStyle';
import { KINDS, kindStyle, palette } from './lib/theme';
import type { Area, Building, Curb, Kind, LngLat, Spot } from './lib/types';
import { KIND_LABEL } from './lib/copy';
import { routeTail, type Route } from './lib/navigation';
import { IconMinus, IconPlus, IconTarget } from './icons';

interface Props {
  area: Area | null;
  hidden: Set<Kind>;
  /** The block face the list is pointing at; drawn brighter with an arc to the door. */
  focus: Spot | null;
  /** The drive to a parking spot, when the driver has asked for directions. */
  route: Route | null;
  onSelect: (group: string) => void;
}

setWorkerUrl(workerUrl);

const VIEW = { zoom: 15.6, pitch: 56, bearing: -18 };
const dash = new PathStyleExtension({ dash: true });

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Keep the destination clear of the panel, which covers the left edge or the bottom half. */
function viewPadding() {
  return window.matchMedia('(min-width: 760px)').matches
    ? { left: 440, top: 0, right: 0, bottom: 0 }
    : { left: 0, top: 0, right: 0, bottom: Math.round(window.innerHeight * 0.5) };
}

function pill(className: string) {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

export function MapView({ area, hidden, focus, route, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const overlay = useRef<MapboxOverlay | null>(null);
  const venueMarker = useRef<Marker | null>(null);
  const focusMarker = useRef<Marker | null>(null);
  const startMarker = useRef<Marker | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const m = new MapLibreMap({
      container: container.current!,
      style: mapStyle,
      center: [-87.658, 41.9694],
      ...VIEW,
      maxPitch: 70,
      minZoom: 12,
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
          html: `<strong>${curb.block} ${curb.street}</strong><span>${KIND_LABEL[curb.kind]} · ${curb.side} side</span>`,
          // deck.gl ships dark inline defaults; clear them so .map-tip in styles.css applies.
          style: { background: '', color: '', padding: '', fontSize: '' },
        };
      },
    });
    m.addControl(deck);
    map.current = m;
    overlay.current = deck;
    venueMarker.current = new Marker({ element: pill('map-pin map-pin--venue'), anchor: 'bottom', offset: [0, -44] });
    focusMarker.current = new Marker({ element: pill('map-pin'), anchor: 'bottom', offset: [0, -10] });
    startMarker.current = new Marker({ element: pill('map-pin'), anchor: 'bottom', offset: [0, -10] });
    startMarker.current.getElement().textContent = 'Start';
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // Fly to a new destination.
  useEffect(() => {
    const m = map.current;
    if (!m || !area) return;
    const marker = venueMarker.current!;
    marker.getElement().textContent = area.name;
    marker.setLngLat(area.center).addTo(m);
    const camera = { center: area.center, ...VIEW, padding: viewPadding() };
    if (reducedMotion()) m.jumpTo(camera);
    else m.flyTo({ ...camera, duration: 1600, essential: false });
  }, [area]);

  // Label the focused block face and bring it into view alongside the destination.
  useEffect(() => {
    const m = map.current;
    const marker = focusMarker.current;
    if (!m || !marker) return;
    if (!focus || !area) {
      marker.remove();
      return;
    }
    marker.getElement().textContent = `${focus.walkMin} min walk`;
    marker.setLngLat(focus.anchor).addTo(m);
    const bounds = new LngLatBounds(area.center, area.center).extend(focus.anchor);
    const pad = viewPadding();
    m.fitBounds(bounds, {
      padding: { left: pad.left + 120, right: 120, top: 140, bottom: pad.bottom + 120 },
      maxZoom: 16.3,
      pitch: VIEW.pitch,
      bearing: m.getBearing(),
      duration: reducedMotion() ? 0 : 900,
    });
  }, [focus, area]);

  // Mark where the drive starts and frame it. A long drive is framed on its last stretch,
  // since the map cannot zoom out far enough to show all of it.
  useEffect(() => {
    const m = map.current;
    const marker = startMarker.current;
    if (!m || !marker) return;
    if (!route || route.path.length < 2) {
      marker.remove();
      return;
    }
    marker.setLngLat(route.path[0]).addTo(m);
    const shown = route.metres > 6000 ? routeTail(route.path, 2000) : route.path;
    const bounds = new LngLatBounds(shown[0], shown[0]);
    for (const point of shown) bounds.extend(point);
    if (area) bounds.extend(area.center);
    const pad = viewPadding();
    m.fitBounds(bounds, {
      padding: { left: pad.left + 80, right: 80, top: 120, bottom: pad.bottom + 80 },
      maxZoom: 16.3,
      pitch: VIEW.pitch,
      bearing: m.getBearing(),
      duration: reducedMotion() ? 0 : 900,
    });
  }, [route, area]);

  const rings = useMemo(
    () => (area ? [5, 10].map((min) => ({ min, path: circle(area.center, metresForWalk(min)) })) : []),
    [area],
  );
  const badges = useMemo(() => (area ? toBadges(area) : []), [area]);

  useEffect(() => {
    if (!overlay.current) return;
    if (!area) {
      overlay.current.setProps({ layers: [] });
      return;
    }
    const focused = focus ? area.curbs.filter((c) => c.group === focus.group) : [];

    const layers = [
      new PathLayer<{ min: number; path: LngLat[] }>({
        id: 'walk-rings',
        data: rings,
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
      // The drive: a white line with a dark casing so it reads against roads and curb colours alike.
      new PathLayer<Route>({
        id: 'route-casing',
        data: route ? [route] : [],
        getPath: (d) => d.path,
        getColor: [24, 22, 48, 255],
        getWidth: 10,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      new PathLayer<Route>({
        id: 'route',
        data: route ? [route] : [],
        getPath: (d) => d.path,
        getColor: [...palette.white, 255],
        getWidth: 5,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      // A white underlay makes the focused block face read as selected without changing its colour.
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
          data: area.curbs.filter((c) => c.kind === kind),
          visible: !hidden.has(kind),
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
          data: area.curbs.filter((c) => c.kind === kind),
          visible: !hidden.has(kind),
          getPath: (d) => d.path,
          getColor: [...style.color, style.alpha],
          getWidth: style.width,
          widthUnits: 'pixels',
          widthMinPixels: 1.5,
          capRounded: !style.dash,
          jointRounded: true,
          pickable: true,
          autoHighlight: true,
          highlightColor: [...palette.white, 255],
          onClick: ({ object }) => object && onSelectRef.current(object.group),
          ...(style.dash ? { extensions: [dash], getDashArray: style.dash, dashJustified: true } : {}),
        });
      }),
      // Badges are labels, so they stay readable in front of the buildings.
      ...[...KINDS].reverse().map(
        (kind) =>
          new IconLayer<Badge>({
            id: `badges-${kind}`,
            data: badges.filter((b) => b.kind === kind),
            visible: !hidden.has(kind),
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
        data: focus ? [focus] : [],
        getSourcePosition: (d) => d.anchor,
        getTargetPosition: () => area.center,
        getSourceColor: [...palette.white, 255],
        getTargetColor: [...palette.magenta, 255],
        getWidth: 2.5,
        getHeight: 0.45,
      }),
    ];
    overlay.current.setProps({ layers });
  }, [area, hidden, focus, route, rings, badges]);

  const recenter = () => {
    if (!area) return;
    map.current?.easeTo({ center: area.center, ...VIEW, padding: viewPadding(), duration: reducedMotion() ? 0 : 700 });
  };
  const zoom = (delta: number) => map.current?.easeTo({ zoom: map.current.getZoom() + delta, duration: reducedMotion() ? 0 : 250 });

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
        <button type="button" className="icon-button" aria-label="Center on destination" onClick={recenter}>
          <IconTarget />
        </button>
      </div>
    </section>
  );
}
