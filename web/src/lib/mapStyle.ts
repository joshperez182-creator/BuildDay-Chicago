import type { StyleSpecification } from 'maplibre-gl';
import { palette } from './theme';

/**
 * A deliberately quiet navy basemap built on OpenFreeMap's tiles (no API key).
 * Streets and labels stay close to the ground colour so the parking layers carry the map.
 */
const font = ['Noto Sans Regular'];

export const mapStyle: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    omt: {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet',
      attribution:
        '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://data.cityofchicago.org">City of Chicago</a>',
    },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': palette.navy } },
    { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': palette.navyDeep } },
    {
      id: 'park',
      type: 'fill',
      source: 'omt',
      'source-layer': 'park',
      paint: { 'fill-color': '#23223f' },
    },
    {
      id: 'road-minor',
      type: 'line',
      source: 'omt',
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'tertiary']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': palette.navyRoad,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 12, 0.6, 16, 7, 19, 30],
      },
    },
    {
      id: 'road-major',
      type: 'line',
      source: 'omt',
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'trunk', 'motorway']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': palette.navyRoadMajor,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 12, 1.2, 16, 12, 19, 46],
      },
    },
    {
      id: 'rail',
      type: 'line',
      source: 'omt',
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]],
      paint: { 'line-color': palette.navyRoadMajor, 'line-width': 1, 'line-dasharray': [4, 3] },
    },
    {
      id: 'road-label',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'transportation_name',
      minzoom: 14,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['get', 'name'],
        'text-font': font,
        'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10, 18, 14],
        'text-letter-spacing': 0.04,
      },
      paint: { 'text-color': 'rgba(255,255,255,0.72)', 'text-halo-color': palette.navy, 'text-halo-width': 1.5 },
    },
  ],
};
