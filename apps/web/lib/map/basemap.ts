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
