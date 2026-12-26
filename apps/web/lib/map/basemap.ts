/**
 * The map under the pins: vector tiles of OpenStreetMap data from OpenFreeMap
 * (free, no key, commercial use allowed, no uptime promise:
 * https://openfreemap.org/tos/). It is light in the dark theme too. The variable
 * switches to another provider or to a self-hosted copy; the style must be light
 * and have the "Noto Sans" fonts, or the numbers on the pins don't show.
 */
export const BASEMAP_STYLE = process.env.NEXT_PUBLIC_MAP_STYLE || 'https://tiles.openfreemap.org/styles/positron';

export const LABEL_FONT = ['Noto Sans Bold'];

/** Credits OpenFreeMap's style doesn't know about. GeoNames asks for one under CC BY 4.0. */
export const EXTRA_ATTRIBUTION = '<a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a>';

/**
 * The background's own colors: cool like the app, and quiet, so that pins, names
 * and paths of the family stand out. Rivers and borders are stronger than in
 * the original style, because villages and districts are found by them.
 */
export const MAP_COLORS = {
  land: '#f6f8fb',
  forest: '#e8eeef',
  town: '#edf0f4',
  water: '#cfdae6',
  river: '#a8bfd4',
  border: '#97a5b7',
  label: '#566274',
} as const;

/** Today's roads say nothing about where people lived in 1870; close up they help to find a street. */
export const ROADS_FROM_ZOOM = 12;

/** Another provider's style keeps its own look. */
export const RESTYLE_BASEMAP = !process.env.NEXT_PUBLIC_MAP_STYLE;
