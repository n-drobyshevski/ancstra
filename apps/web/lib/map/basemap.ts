import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

/**
 * The map under the pins: vector tiles of OpenStreetMap data from OpenFreeMap
 * (free, no key, commercial use allowed, no uptime promise:
 * https://openfreemap.org/tos/). The variable switches to another provider or to
 * a self-hosted copy; that style must be light and have the "Noto Sans" fonts,
 * or the numbers on the pins don't show.
 */
export const BASEMAP_STYLE = process.env.NEXT_PUBLIC_MAP_STYLE || 'https://tiles.openfreemap.org/styles/positron';

/** Another provider's style keeps its own look. */
export const RESTYLE_BASEMAP = !process.env.NEXT_PUBLIC_MAP_STYLE;

/** On the map and what belongs to it. A style that stays light needs light pins in the dark theme too. */
export const MAP_THEME_CLASS = RESTYLE_BASEMAP ? '' : 'always-light';

export const LABEL_FONT = ['Noto Sans Bold'];

/** Credits OpenFreeMap's style doesn't know about. GeoNames asks for one under CC BY 4.0. */
export const EXTRA_ATTRIBUTION = '<a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a>';

/**
 * The background's own colors: cool like the app, and quiet, so that pins, names
 * and paths of the family stand out. Rivers and borders are stronger than in
 * the original style, because villages and districts are found by them. The dark
 * land is a step lighter than the page and the names stop short of white, so
 * that the map is easy on the eyes at night.
 */
export const MAP_COLORS = {
  light: {
    land: '#f6f8fb', forest: '#e8eeef', town: '#edf0f4', water: '#cfdae6', river: '#a8bfd4', border: '#97a5b7',
    label: '#566274', road: '#ffffff', roadEdge: '#dadee4', badge: 1,
  },
  dark: {
    land: '#272b34', forest: '#253231', town: '#30343d', water: '#171e29', river: '#456078', border: '#5c6470',
    label: '#999fa8', road: '#44484f', roadEdge: '#373b42', badge: 0,
  },
} as const;
export type MapTheme = keyof typeof MAP_COLORS;

/** Today's roads say nothing about where people lived in 1870; close up they help to find a street. */
const ROADS_FROM_ZOOM = 12;
const MODERN = /^(transportation|aeroway|aerodrome|building|housenumber)/;

/**
 * The colors of a layer of the background, none for our own. Both themes set the
 * same properties, or a color would stay behind when the theme changes.
 */
export function basemapPaint(layer: LayerSpecification, theme: MapTheme): Record<string, string | number> {
  const c = MAP_COLORS[theme];
  if (layer.type === 'background') return { 'background-color': c.land };
  if (!('source-layer' in layer)) return {};
  const from = layer['source-layer'] ?? '';
  if (layer.type === 'symbol') {
    // The badges behind road numbers are white pictures.
    return { 'text-color': c.label, 'text-halo-color': c.land, ...(layer.id.includes('shield') && { 'icon-opacity': c.badge }) };
  }
  if (layer.type === 'fill') {
    if (from === 'water') return { 'fill-color': c.water };
    if (from === 'building') return { 'fill-color': c.town, 'fill-outline-color': c.roadEdge };
    if (from === 'transportation') return { 'fill-color': c.land };
    return { 'fill-color': /^(landuse|aeroway)$/.test(from) ? c.town : c.forest };
  }
  if (layer.type === 'line') {
    if (from === 'waterway') return { 'line-color': c.river };
    if (from === 'boundary') return { 'line-color': c.border };
    if (layer.id.includes('pier')) return { 'line-color': c.land };
    return { 'line-color': /inner|dashline|runway$/.test(layer.id) ? c.road : c.roadEdge };
  }
  return {};
}

/**
 * The provider's style before it is drawn. Names are in the language of the
 * interface; where the map has none, the local name. What didn't exist when the
 * events happened is left out.
 */
export function styleBasemap(style: StyleSpecification, locale: string, theme: MapTheme): StyleSpecification {
  const fields = locale === 'en' ? ['name:en', 'name:latin', 'name'] : [`name:${locale}`, 'name'];
  const name = ['coalesce', ...fields.map((f) => ['get', f])] as ExpressionSpecification;
  return {
    ...style,
    layers: style.layers.map((layer) => {
      const named = layer.type === 'symbol' && JSON.stringify(layer.layout?.['text-field'] ?? '').includes('name');
      const modern = RESTYLE_BASEMAP && 'source-layer' in layer && MODERN.test(layer['source-layer'] ?? '');
      return {
        ...layer,
        ...(named && { layout: { ...layer.layout, 'text-field': name } }),
        ...(modern && { minzoom: Math.max(layer.minzoom ?? 0, ROADS_FROM_ZOOM) }),
        ...(RESTYLE_BASEMAP && { paint: { ...layer.paint, ...basemapPaint(layer, theme) } }),
      } as LayerSpecification;
    }),
  };
}
