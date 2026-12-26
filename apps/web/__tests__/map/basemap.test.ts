import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { basemapPaint, MAP_COLORS, styleBasemap } from '@/lib/map/basemap';

const layer = (id: string, type: string, from?: string, more = {}) =>
  ({ id, type, ...(from && { source: 'tiles', 'source-layer': from }), ...more }) as LayerSpecification;

const LAYERS = [
  layer('background', 'background'),
  layer('water', 'fill', 'water'),
  layer('wood', 'fill', 'landcover'),
  layer('residential', 'fill', 'landuse'),
  layer('building', 'fill', 'building', { minzoom: 13 }),
  layer('road_area_pier', 'fill', 'transportation'),
  layer('waterway', 'line', 'waterway', { paint: { 'line-width': 2 } }),
  layer('boundary_2', 'line', 'boundary'),
  layer('road_pier', 'line', 'transportation'),
  layer('highway_major_casing', 'line', 'transportation'),
  layer('highway_major_inner', 'line', 'transportation'),
  layer('label_city', 'symbol', 'place', { layout: { 'text-field': ['get', 'name:latin'], 'text-size': 14 } }),
  layer('highway-shield', 'symbol', 'transportation_name', { layout: { 'text-field': '{ref}' } }),
];
const style: StyleSpecification = { version: 8, sources: {}, layers: LAYERS };
const find = (s: StyleSpecification, id: string) => s.layers.find((l) => l.id === id)! as LayerSpecification & Record<string, never>;

describe('the background map', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('sets the same properties in both themes, so nothing stays behind when the theme changes', () => {
    for (const l of LAYERS) {
      const [light, dark] = [basemapPaint(l, 'light'), basemapPaint(l, 'dark')];
      expect(Object.keys(light).length, l.id).toBeGreaterThan(0);
      expect(Object.keys(dark), l.id).toEqual(Object.keys(light));
    }
  });

  it("leaves the family's own layers alone", () => {
    expect(basemapPaint(layer('pin-names', 'symbol'), 'dark')).toEqual({});
  });

  it('colors the style before it is drawn and keeps the rest of its paint', () => {
    const dark = styleBasemap(style, 'en', 'dark');
    expect(find(dark, 'background').paint).toEqual({ 'background-color': MAP_COLORS.dark.land });
    expect(find(dark, 'waterway').paint).toEqual({ 'line-width': 2, 'line-color': MAP_COLORS.dark.river });
    expect(find(dark, 'highway_major_inner').paint).toEqual({ 'line-color': MAP_COLORS.dark.road });
    expect(find(dark, 'highway_major_casing').paint).toEqual({ 'line-color': MAP_COLORS.dark.roadEdge });
  });

  it("leaves another provider's style in its own colors, on a map that stays light", async () => {
    vi.stubEnv('NEXT_PUBLIC_MAP_STYLE', 'https://tiles.example.org/style.json');
    vi.resetModules();
    const other = await import('@/lib/map/basemap');
    const same = other.styleBasemap(style, 'en', 'light');
    expect(find(same, 'waterway')).toEqual(find(style, 'waterway'));
    expect(find(same, 'highway_major_inner').minzoom).toBeUndefined();
    expect(other.MAP_THEME_CLASS).toBe('always-light');
  });

  it('shows modern roads and houses only close up', () => {
    const light = styleBasemap(style, 'en', 'light');
    expect(find(light, 'highway_major_inner').minzoom).toBe(12);
    expect(find(light, 'building').minzoom).toBe(13);
    expect(find(light, 'boundary_2').minzoom).toBeUndefined();
  });

  it('writes names in the language of the interface, and leaves road numbers', () => {
    const ru = styleBasemap(style, 'ru', 'light');
    expect(find(ru, 'label_city').layout).toEqual({ 'text-field': ['coalesce', ['get', 'name:ru'], ['get', 'name']], 'text-size': 14 });
    expect(find(ru, 'highway-shield').layout).toEqual({ 'text-field': '{ref}' });
  });
});
