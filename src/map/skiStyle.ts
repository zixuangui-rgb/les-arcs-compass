/**
 * The winter map. One style, all files our own, no network. Order from bottom to top is the point of this file:
 * snow, forest, relief, pistes, lifts, route, houses, and only then words and arrows.
 */
import type { Map as MapLibreMap, MapOptions } from 'maplibre-gl';
import { ARROW_COLOR } from './skiSprites';

export type SkiStyle = Exclude<NonNullable<MapOptions['style']>, string>;
type Layer = SkiStyle['layers'][number];

/** Expressions are checked by MapLibre when the style loads. Spelling their types out here would hide the map. */
const expr = (...parts: unknown[]) => parts as never;
const list = (...values: unknown[]) => expr('literal', values);
const get = (key: string) => expr('get', key);
const is = (key: string, value: unknown) => expr('==', get(key), value);
const isNot = (key: string, value: unknown) => expr('!=', get(key), value);
const all = (...filters: unknown[]) => expr('all', ...filters);
/** Pairs of zoom and value. */
const byZoom = (...stops: unknown[]) => expr('interpolate', ['linear'], ['zoom'], ...stops);
/** Pairs of grade and value, then the value for everything else. */
const byGrade = (...cases: unknown[]) => expr('match', ['coalesce', ['get', 'grade'], 'unknown'], ...cases);
/** The same for the state that SkiMap3D writes on a line. */
const byState = (...cases: unknown[]) => expr('match', ['coalesce', ['feature-state', 'vis'], 'normal'], ...cases);

const FADED = ['dim', 'trap', 'over_limit'];
const ON_ROUTE = ['route', 'active'];
const LINE_OPACITY = byState(FADED, 0.26, 'closed', 0.38, ON_ROUTE, 1, 0.95);
const CASING_OPACITY = byState(FADED, 0.3, 'closed', 0.6, 0.95);
const ROUTE_ONLY = byState(ON_ROUTE, 1, 0);
const CLOSED_ONLY = byState('closed', 0.95, 0);
/** The route has arrows of its own. */
const ARROW_OPACITY = byState(FADED, 0.26, ['closed', ...ON_ROUTE], 0, 1);

const { green, blue, red, black, natur } = ARROW_COLOR;
const GRADE_LINE = byGrade('green', green, 'blue', blue, 'red', red, 'black', black, 'natur', natur, '#7A7F87');
/** Darker than the lines where white around small letters would not be enough. */
const GRADE_TEXT = byGrade('green', '#14703D', 'blue', '#1459B3', 'red', '#B81F24', 'black', black, 'natur', '#754C00', '#5A616B');
const LIFT_DARK = '#23303E';
const INK = '#121C26';
const WHITE = '#FFFFFF';
const CLOSED = '#9A2B2B';

const BOLD = ['Noto Sans Bold'];
const REGULAR = ['Noto Sans Regular'];

const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
const joined = { 'line-join': 'round' } as const;

/** `2 100 m`, with a plain space: the narrow one lies outside the glyph files we carry. */
const metres = (key: string) =>
  expr('case', ['>=', ['get', key], 1000],
    ['concat', ['to-string', ['floor', ['/', ['get', key], 1000]]], ' ', ['slice', ['to-string', ['get', key]], 1], ' m'],
    ['concat', ['to-string', ['get', key]], ' m']);
/** The height below the name, but only where the data vouches for it. */
const nameAndHeight = expr('case', ['==', ['get', 'showEle'], true], ['concat', ['get', 'name'], '\n', metres('eleDisplayM')], ['get', 'name']);

const halo = (color: string, width = 2.2) => ({ 'text-color': color, 'text-halo-color': WHITE, 'text-halo-width': width });

/** White casing, dark cable and pylons across it: a lift, whatever the colour of the piste beside it. */
function liftTier(tier: 1 | 2, minzoom: number, color: string, from: number, to: number): Layer[] {
  const shared = { type: 'line', source: 'lifts', minzoom, filter: is('tier', tier) } as const;
  return [
    { ...shared, id: `lifts-tier${tier}-casing`, layout: round, paint: { 'line-color': WHITE, 'line-opacity': CASING_OPACITY, 'line-width': byZoom(11.2, from + 2, 16, to + 3) } },
    { ...shared, id: `lifts-tier${tier}`, layout: round, paint: { 'line-color': color, 'line-opacity': LINE_OPACITY, 'line-width': byZoom(11.2, from, 16, to) } },
    { ...shared, id: `lifts-tier${tier}-pylons`, layout: joined, paint: { 'line-color': color, 'line-opacity': LINE_OPACITY, 'line-width': byZoom(11.2, from * 2.4, 16, to * 2.6), 'line-dasharray': [0.6, 5] } },
  ];
}

/** A route follows the very lines of the map: three strokes on top of them, seen only where the state says so. */
function routeOn(source: 'pistes' | 'lifts', color: string): Layer[] {
  const width = (from: number, to: number, more: number) => byZoom(11.2, byState('active', from + more, from), 16, byState('active', to + more, to));
  const shared = { type: 'line', source, layout: round } as const;
  return [
    { ...shared, id: `route-${source}-glow`, paint: { 'line-color': INK, 'line-opacity': ROUTE_ONLY, 'line-width': width(9.5, 13, 2) } },
    { ...shared, id: `route-${source}-casing`, paint: { 'line-color': WHITE, 'line-opacity': ROUTE_ONLY, 'line-width': width(8, 11, 2) } },
    { ...shared, id: `route-${source}-core`, paint: { 'line-color': color, 'line-opacity': ROUTE_ONLY, 'line-width': width(4.4, 6.4, 2) } },
  ];
}

/** `down`: the route takes this lift downhill. Better no arrow than one that points the other way. */
function liftArrows(id: string, minzoom: number, filter: never): Layer {
  return {
    id, type: 'symbol', source: 'lifts', minzoom, filter: all(is('flow', true), filter),
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 150, 'icon-image': 'arrow-lift', 'icon-rotation-alignment': 'map', 'icon-keep-upright': false,
      'icon-size': byZoom(12.6, 0.72, 16, 1),
    },
    paint: { 'icon-opacity': expr('case', ['boolean', ['feature-state', 'down'], false], 0, byState(FADED, 0.26, 'closed', 0, 1)) },
  };
}

function liftNames(tier: 1 | 2 | 3, minzoom: number): Layer {
  return {
    id: `lift-names-t${tier}`, type: 'symbol', source: 'lifts', minzoom,
    filter: all(is('tier', tier), isNot('labelHidden', true), isNot('name', null)),
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': get('name'), 'text-font': BOLD,
      'text-size': byZoom(12, tier === 1 ? 12 : 11, 16, 13), 'text-offset': [0, -1], 'text-max-angle': 30,
    },
    paint: halo('#1D2B38'),
  };
}

function pisteNames(id: string, minzoom: number, filter: never): Layer {
  return {
    id, type: 'symbol', source: 'piste-names', minzoom, filter,
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 420, 'symbol-sort-key': expr('-', ['get', 'lengthM']), 'text-field': get('name'),
      'text-font': BOLD, 'text-size': byZoom(12.8, 11, 16, 13), 'text-max-angle': 38, 'text-padding': 3,
    },
    paint: halo(GRADE_TEXT),
  };
}

function stations(id: string, minzoom: number, filter: never): Layer {
  return {
    id, type: 'symbol', source: 'stations', minzoom, filter: all(isNot('labelHidden', true), filter),
    layout: {
      'icon-image': 'station-dot', 'icon-allow-overlap': true, 'text-field': metres('eleDisplayM'), 'text-font': REGULAR, 'text-size': 11,
      'text-anchor': 'top', 'text-offset': [0, 0.6], 'text-optional': true,
    },
    paint: halo('#2A3B4D', 1.8),
  };
}

function peaks(id: string, minzoom: number, filter: never, size: number): Layer {
  return {
    id, type: 'symbol', source: 'places', minzoom, filter: all(is('kind', 'peak'), isNot('label', false), filter),
    layout: {
      'symbol-sort-key': expr('-', ['get', 'ele']), 'icon-image': 'peak-tri', 'text-field': nameAndHeight, 'text-font': BOLD, 'text-size': size,
      'text-anchor': 'top', 'text-offset': [0, 0.7], 'text-line-height': 1.15, 'text-max-width': 12,
    },
    paint: halo('#1E2B38', 2),
  };
}

const NOTHING = { type: 'FeatureCollection', features: [] } as const;

const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noreferrer">${text}</a>`;

/** Absolute, because part of it is loaded by a worker whose own address is another one. Outside a browser: as given. */
function absolute(baseUrl: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return typeof document === 'undefined' ? base : new URL(base, document.baseURI).href;
}

/** The name beside the house of UCPA. Its mark always stays. */
export const nameHome = (map: MapLibreMap, shown: boolean): void => void map.setLayoutProperty('places-ucpa', 'text-field', shown ? get('name') : '');

export function createSkiMapStyle(baseUrl: string): SkiStyle {
  const base = absolute(baseUrl);
  const file = (name: string) => ({ type: 'geojson', data: `${base}map-v3/${name}.geojson` }) as const;
  // Two sources with the same tiles: one shared by relief and shading makes the ground tremble while zooming.
  const dem = { type: 'raster-dem' as const, tiles: ['alpine-dem://{z}/{x}/{y}.png'], tileSize: 256, encoding: 'terrarium' as const, minzoom: 10, maxzoom: 12 };

  const layers: Layer[] = [
    /* ---------- The mountain ---------- */
    { id: 'background', type: 'background', paint: { 'background-color': '#EEF4FA' } },
    { id: 'forests', type: 'fill', source: 'forests', paint: { 'fill-color': '#B6CEBA', 'fill-opacity': byZoom(11.5, 0.65, 15, 0.55), 'fill-antialias': false } },
    {
      id: 'hillshade', type: 'hillshade', source: 'hillshade-dem',
      paint: {
        'hillshade-method': 'igor', 'hillshade-exaggeration': 0.62, 'hillshade-highlight-color': '#FFF9EC', 'hillshade-shadow-color': '#4669A0',
        'hillshade-accent-color': '#5C7DA8', 'hillshade-illumination-direction': 315, 'hillshade-illumination-anchor': 'map',
      },
    },
    {
      id: 'piste-areas', type: 'fill', source: 'piste-areas',
      paint: { 'fill-color': byGrade('green', green, 'blue', blue, 'red', red, 'black', black, 'natur', natur, '#DCE6F0'), 'fill-opacity': 0.16 },
    },
    { id: 'contours-50', type: 'line', source: 'contours', minzoom: 13, filter: isNot('major', true), paint: { 'line-color': '#8DA6BE', 'line-width': 0.55, 'line-opacity': 0.45 } },
    { id: 'contours-200', type: 'line', source: 'contours', minzoom: 11.5, filter: is('major', true), paint: { 'line-color': '#6E8BA7', 'line-width': 1.1, 'line-opacity': 0.62 } },

    /* ---------- Pistes ---------- */
    { id: 'pistes-casing', type: 'line', source: 'pistes', layout: round, paint: { 'line-color': WHITE, 'line-opacity': CASING_OPACITY, 'line-width': byZoom(11.2, 3.4, 13, 5, 16, 8) } },
    {
      id: 'pistes-solid', type: 'line', source: 'pistes', filter: expr('in', ['get', 'grade'], list('green', 'blue', 'black')), layout: round,
      paint: {
        'line-color': GRADE_LINE, 'line-opacity': LINE_OPACITY,
        'line-width': byZoom(11.2, byGrade('green', 2.2, 'blue', 2.1, 2.3), 16, byGrade('green', 4.2, 'blue', 4, 4.3)),
      },
    },
    // Red and green look alike to one man in twelve, and from afar there is no arrow yet to tell them apart. So red is a long
    // dash with a short gap: neither the even dash of a natur run nor the dots of an unknown one.
    { id: 'pistes-red', type: 'line', source: 'pistes', filter: is('grade', 'red'), layout: joined, paint: { 'line-color': GRADE_LINE, 'line-opacity': LINE_OPACITY, 'line-width': byZoom(11.2, 2, 16, 3.8), 'line-dasharray': [8, 2] } },
    { id: 'pistes-natur', type: 'line', source: 'pistes', filter: is('grade', 'natur'), layout: joined, paint: { 'line-color': GRADE_LINE, 'line-opacity': LINE_OPACITY, 'line-width': byZoom(11.2, 1.9, 16, 3.6), 'line-dasharray': [3.5, 2.5] } },
    { id: 'pistes-unknown', type: 'line', source: 'pistes', filter: is('grade', 'unknown'), layout: joined, paint: { 'line-color': GRADE_LINE, 'line-opacity': LINE_OPACITY, 'line-width': byZoom(11.2, 1.7, 16, 3.2), 'line-dasharray': [1.5, 2] } },
    { id: 'pistes-closed', type: 'line', source: 'pistes', layout: joined, paint: { 'line-color': CLOSED, 'line-opacity': CLOSED_ONLY, 'line-width': byZoom(11.2, 2.4, 16, 4.6), 'line-dasharray': [2, 2] } },

    /* ---------- Lifts ---------- */
    { id: 'lifts-tier3-casing', type: 'line', source: 'lifts', minzoom: 13.6, filter: is('tier', 3), layout: round, paint: { 'line-color': WHITE, 'line-opacity': CASING_OPACITY, 'line-width': byZoom(13.6, 3.4, 16, 5) } },
    { id: 'lifts-tier3', type: 'line', source: 'lifts', minzoom: 13.6, filter: is('tier', 3), layout: joined, paint: { 'line-color': '#5B6B7C', 'line-opacity': LINE_OPACITY, 'line-width': byZoom(13.6, 1.5, 16, 2.4), 'line-dasharray': [4, 2.5] } },
    // From the first view on, also on the smallest phone: the chairs out of 1600 are the first thing to look for.
    ...liftTier(2, 11.9, '#354556', 1.7, 2.8),
    ...liftTier(1, 11.2, LIFT_DARK, 2.2, 3.6),
    { id: 'lifts-closed', type: 'line', source: 'lifts', layout: joined, paint: { 'line-color': CLOSED, 'line-opacity': CLOSED_ONLY, 'line-width': byZoom(11.2, 2.4, 16, 4.2), 'line-dasharray': [2, 2] } },

    /* ---------- The route ---------- */
    {
      id: 'route-transfer-casing', type: 'line', source: 'active-route', filter: is('role', 'transfer'), layout: round,
      paint: { 'line-color': WHITE, 'line-width': byZoom(11.2, 5.5, 16, 8) },
    },
    {
      id: 'route-transfer-line', type: 'line', source: 'active-route', filter: is('role', 'transfer'), layout: joined,
      paint: {
        'line-color': expr('match', ['get', 'kind'], 'navette', '#3D5B78', INK), 'line-width': byZoom(11.2, 2.6, 16, 4),
        'line-dasharray': expr('match', ['get', 'kind'], 'navette', list(5, 3), list(2, 2)),
      },
    },
    ...routeOn('pistes', GRADE_LINE),
    ...routeOn('lifts', LIFT_DARK),
    { id: 'route-lifts-pylons', type: 'line', source: 'lifts', layout: joined, paint: { 'line-color': LIFT_DARK, 'line-opacity': ROUTE_ONLY, 'line-width': byZoom(11.2, 9, 16, 12), 'line-dasharray': [0.4, 3] } },
    // Lies on the ground in real metres. Below the houses, like everything else that is draped over the snow.
    { id: 'gps-accuracy-ring', type: 'fill', source: 'gps', filter: is('role', 'accuracy'), paint: { 'fill-color': '#1459B3', 'fill-opacity': 0.14, 'fill-outline-color': '#1459B3' } },

    /* ---------- Houses: above every line, below every word ---------- */
    {
      id: 'buildings-3d', type: 'fill-extrusion', source: 'buildings', minzoom: 13.6,
      paint: {
        'fill-extrusion-color': expr('case', ['==', ['get', 'isUcpa'], true], '#C86D3B', '#E8DDD0'),
        'fill-extrusion-height': expr('coalesce', ['get', 'height'], 11), 'fill-extrusion-opacity': 0.92, 'fill-extrusion-vertical-gradient': true,
      },
    },

    /* ---------- Words and arrows. The last one here is placed first when there is no room for all ---------- */
    {
      id: 'contour-labels', type: 'symbol', source: 'contours', minzoom: 13.4, filter: is('major', true),
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': metres('ele'), 'text-font': REGULAR, 'text-size': 10.5, 'text-max-angle': 25 },
      paint: halo('#5A748E', 1.6),
    },
    {
      id: 'piste-flow-arrows', type: 'symbol', source: 'pistes', minzoom: 12.4, filter: is('flow', true),
      layout: {
        'symbol-placement': 'line', 'symbol-spacing': 130,
        'icon-image': byGrade('green', 'arrow-green', 'blue', 'arrow-blue', 'red', 'arrow-red', 'black', 'arrow-black', 'natur', 'arrow-natur', 'arrow-unknown'),
        'icon-rotation-alignment': 'map', 'icon-keep-upright': false, 'icon-allow-overlap': false, 'icon-size': byZoom(12.4, 0.62, 13, 0.72, 16, 1),
      },
      paint: { 'icon-opacity': ARROW_OPACITY },
    },
    liftArrows('lift-flow-arrows-t3', 13.6, is('tier', 3)),
    liftArrows('lift-flow-arrows', 12.6, isNot('tier', 3)),
    {
      // Drawn everywhere and seen only on the route, hence without a claim to room.
      id: 'route-flow-arrows', type: 'symbol', source: 'pistes', minzoom: 12.4, filter: is('flow', true),
      layout: {
        'symbol-placement': 'line', 'symbol-spacing': 90, 'icon-image': 'arrow-route', 'icon-rotation-alignment': 'map', 'icon-keep-upright': false,
        'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': byZoom(12.4, 0.72, 16, 1),
      },
      paint: { 'icon-opacity': ROUTE_ONLY },
    },
    pisteNames('piste-names-all', 14, expr('<', ['get', 'lengthM'], 1400)),
    pisteNames('piste-names-major', 12.8, expr('>=', ['get', 'lengthM'], 1400)),
    liftNames(3, 14.6),
    liftNames(2, 13.3),
    liftNames(1, 12.2),
    stations('stations-minor', 15.8, expr('>', ['get', 'minZoom'], 14)),
    stations('stations-major', 14.2, expr('<=', ['get', 'minZoom'], 14)),
    {
      id: 'places-pois', type: 'symbol', source: 'places', minzoom: 14.6, filter: all(is('kind', 'poi'), isNot('label', false)),
      layout: { 'text-field': get('name'), 'text-font': REGULAR, 'text-size': 11.5, 'text-max-width': 9 },
      paint: halo('#5B4636', 1.8),
    },
    peaks('places-peaks-secondary', 12.8, expr('<', ['get', 'ele'], 3000), 11),
    peaks('places-peaks-major', 11.2, expr('>=', ['get', 'ele'], 3000), 12),
    {
      id: 'places-villages', type: 'symbol', source: 'places', minzoom: 11.2,
      filter: all(expr('in', ['get', 'kind'], list('hub', 'village')), isNot('label', false)),
      layout: { 'text-field': nameAndHeight, 'text-font': BOLD, 'text-size': byZoom(11.2, 12.5, 15, 15), 'text-max-width': 12, 'text-line-height': 1.15 },
      paint: halo(INK, 2.4),
    },
    {
      id: 'places-ucpa', type: 'symbol', source: 'places', minzoom: 11.2, filter: is('kind', 'home'),
      layout: {
        'icon-image': 'ucpa-pin', 'icon-allow-overlap': true, 'text-field': get('name'), 'text-font': BOLD, 'text-size': byZoom(11.2, 13, 15, 15),
        'text-variable-anchor': ['bottom', 'top', 'left', 'right'], 'text-radial-offset': 0.9, 'text-optional': true,
      },
      paint: halo('#A64920', 2.4),
    },
    {
      id: 'route-step-markers', type: 'symbol', source: 'active-route', filter: is('role', 'step'),
      layout: {
        'symbol-sort-key': expr('case', ['get', 'active'], 1, 0), 'icon-image': expr('case', ['get', 'active'], 'step-dot-active', 'step-dot'),
        'icon-allow-overlap': true, 'text-allow-overlap': true, 'text-field': get('text'), 'text-font': BOLD, 'text-size': expr('case', ['get', 'active'], 14, 12),
      },
      paint: { 'text-color': expr('case', ['get', 'active'], WHITE, INK) },
    },
    // After the numbers: the name of the place at the end must not give way to one of them.
    {
      id: 'route-end-markers', type: 'symbol', source: 'active-route', filter: expr('in', ['get', 'role'], list('start', 'end')),
      layout: {
        'icon-image': expr('match', ['get', 'role'], 'start', 'pin-start', 'pin-end'), 'icon-anchor': expr('match', ['get', 'role'], 'start', 'center', 'bottom'),
        'icon-allow-overlap': true, 'text-field': get('text'), 'text-font': BOLD, 'text-size': 13, 'text-anchor': 'top', 'text-offset': [0, 1], 'text-optional': true,
      },
      paint: halo(INK, 2.4),
    },
    {
      id: 'gps-user-dot', type: 'symbol', source: 'gps', filter: is('role', 'dot'),
      layout: { 'icon-image': 'gps-dot', 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    },
  ];

  return {
    version: 8,
    glyphs: `${base}glyphs/{fontstack}/{range}.pbf`,
    sources: {
      'terrain-dem': { ...dem, attribution: link('https://github.com/tilezen/joerd/blob/master/docs/attribution.md', 'Mapzen / AWS Terrain Tiles') },
      'hillshade-dem': { ...dem },
      forests: file('forests'),
      'piste-areas': file('piste-areas'),
      contours: file('contours'),
      pistes: { ...file('pistes'), promoteId: 'id', attribution: `© ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}` },
      'piste-names': file('piste-names'),
      lifts: { ...file('lifts'), promoteId: 'id' },
      stations: file('stations'),
      buildings: file('buildings'),
      places: file('places'),
      'active-route': { type: 'geojson', data: NOTHING as never },
      gps: { type: 'geojson', data: NOTHING as never },
    },
    terrain: { source: 'terrain-dem', exaggeration: 1.18 },
    sky: {
      'sky-color': '#8BB3DB', 'horizon-color': '#E6EFF8', 'fog-color': '#ECF2F8',
      'sky-horizon-blend': 0.45, 'horizon-fog-blend': 0.55, 'fog-ground-blend': 0.85,
    },
    layers,
  };
}
