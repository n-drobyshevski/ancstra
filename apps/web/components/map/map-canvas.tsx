'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  AttributionControl,
  LngLatBounds,
  Map as MapLibre,
  NavigationControl,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapMouseEvent,
  type MapTouchEvent,
  type PointLike,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { areaCenter, areaSize, MAX_CORNERS, MIN_CORNERS, type Corner, type MapArea } from '@/lib/map/areas';
import { useIsDark } from '@/hooks/use-is-dark';
import { basemapPaint, BASEMAP_STYLE, EXTRA_ATTRIBUTION, LABEL_FONT, MAP_THEME_CLASS, RESTYLE_BASEMAP, styleBasemap, type MapTheme } from '@/lib/map/basemap';
import { partShares, partsOf, type Coloring } from '@/lib/map/coloring';
import { curve, mainPart, type Position } from '@/lib/map/geo';
import { drawArrow, drawPin, pinImageId, pinRadius, PIN_PREFIX, type PinKind, type PinState } from '@/lib/map/pin-image';
import { spotId, type Pin } from '@/lib/map/pins';
import { splitPlaceText } from '@/lib/map/place-text';
import { cn } from '@/lib/utils';
import { MapTooltip } from './map-tooltip';

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString());

export interface CandidatePin {
  lat: number;
  lng: number;
  label: string;
}

/** An outline being drawn, or a finished one being changed. */
export interface Outline {
  areaId: string | null;
  color: string;
  corners: Corner[];
  /** Closed: corners can be dragged, clicks add nothing. */
  closed: boolean;
}

export interface MapCanvasProps {
  pins: readonly Pin[];
  /** What the colors of the pins stand for; null for one color. */
  coloring: Coloring | null;
  /** The categories shown, empty for all. */
  only: readonly string[];
  /** Pins say more than one thing, so they are rings even when they all have one color. */
  rings: boolean;
  /** Set while one person's life is shown: pins stand alone, joined by a line. */
  path: readonly [number, number][] | null;
  areas: readonly MapArea[];
  /** Places to choose from for a name that fits several. */
  candidates: readonly CandidatePin[];
  selectedId: string | null;
  selectedAreaId: string | null;
  /** Pointed at in the list. */
  hoveredId: string | null;
  /** The next click sets a pin. */
  placing: boolean;
  outline: Outline | null;
  /** The corner picked for removal. */
  corner: number | null;
  /** When this changes, the map moves to show everything drawn. */
  fitKey: string;
  onHover: (pinId: string | null) => void;
  onSelect: (pinId: string | null) => void;
  onSelectArea: (areaId: string) => void;
  onPickCandidate: (index: number) => void;
  onPlace: (position: Position) => void;
  onCorners: (corners: Corner[]) => void;
  onCorner: (index: number | null) => void;
  onClose: () => void;
}

type Properties = Record<string, unknown>;
const EMPTY = { type: 'FeatureCollection' as const, features: [] };
const point = ([lng, lat]: readonly [number, number], properties: Properties) => ({
  type: 'Feature' as const,
  geometry: { type: 'Point' as const, coordinates: [lng, lat] },
  properties,
});
const line = (coordinates: Corner[], properties: Properties = {}) => ({
  type: 'Feature' as const,
  geometry: { type: 'LineString' as const, coordinates },
  properties,
});
const polygon = (corners: readonly Corner[], properties: Properties = {}) => ({
  type: 'Feature' as const,
  geometry: { type: 'Polygon' as const, coordinates: [[...corners, corners[0]!]] },
  properties,
});
const collection = <T,>(features: T[]) => ({ type: 'FeatureCollection' as const, features });

const FULL_CLUSTER = { clusterRadius: 44, clusterMaxZoom: 13 };
/** Eight group colors and one for everyone else are the most a coloring uses, each solid and pale. */
const SLOTS = Array.from({ length: 18 }, (_, i) => `c${i}`);
/** How far off a tap may be, in pixels. */
const REACH = { mouse: 9, touch: 22 };
const SMALL_MAP = 640;
const CREDITS_STAY_MS = 5000;
/** Pixels of a picture for each pixel of the page. */
const imageRatio = () => Math.max(2, Math.ceil(window.devicePixelRatio));

/** A design token as #rrggbb. The tokens are oklch, which WebGL styles can't read. */
function tokenColor(map: MapLibre, token: string): string {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#3b5eb2';
  ctx.fillStyle = getComputedStyle(map.getContainer()).getPropertyValue(token).trim();
  ctx.fillRect(0, 0, 1, 1);
  return `#${[...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/** What our own layers are drawn with, in the theme of the page. */
const inksOf = (map: MapLibre) => ({
  surface: tokenColor(map, '--card'),
  ink: tokenColor(map, '--foreground'),
  accent: tokenColor(map, '--tree-coloring-surname-border'),
});

/** The colors of our layers that don't come with the data. */
function ownPaint({ surface, ink, accent }: ReturnType<typeof inksOf>) {
  const name = { 'text-color': ink, 'text-halo-color': surface };
  const selected: ExpressionSpecification = ['get', 'selected'];
  return {
    path: { 'line-color': accent },
    'area-names': name,
    'pin-names': name,
    marked: name,
    candidates: { 'circle-color': surface, 'circle-stroke-color': accent },
    'candidate-labels': { 'text-color': ink },
    'outline-middles': { 'circle-stroke-color': surface },
    'outline-corners': {
      'circle-color': ['case', selected, ink, surface] as ExpressionSpecification,
      'circle-stroke-color': ['case', selected, surface, ['get', 'color']] as ExpressionSpecification,
    },
  };
}

/** Changes the theme of a map that is already drawn, so the view and the tiles stay. The data brings its own colors. */
function repaint(map: MapLibre, theme: MapTheme) {
  const set = (id: string, paint: object) => {
    for (const [name, value] of Object.entries(paint)) map.setPaintProperty(id, name as 'line-color', value);
  };
  for (const layer of map.getStyle().layers) set(layer.id, basemapPaint(layer, theme));
  const inks = inksOf(map);
  for (const [id, paint] of Object.entries(ownPaint(inks))) set(id, paint);
  // A pin's id has the colors of its parts, not those of its edge and number.
  for (const id of map.listImages()) if (id.startsWith(PIN_PREFIX)) map.removeImage(id);
  const arrow = drawArrow(inks.accent, inks.surface, imageRatio());
  if (arrow) map.updateImage('path-arrow', arrow);
}

function addLayers(map: MapLibre) {
  const inks = inksOf(map);
  const paint = ownPaint(inks);
  const container = getComputedStyle(map.getContainer());
  const ratio = imageRatio();

  map.setMissingStyleImageResolver((id) => {
    const image = id.startsWith(PIN_PREFIX) && !map.hasImage(id) ? drawPin(id, { ...inksOf(map), font: container.fontFamily }, ratio) : null;
    if (image) map.addImage(id, image, { pixelRatio: ratio });
  });
  const arrow = drawArrow(inks.accent, inks.surface, ratio);
  if (arrow) map.addImage('path-arrow', arrow, { pixelRatio: ratio });

  // `tolerance: 0` keeps curves round.
  for (const id of ['areas', 'area-names', 'path', 'candidates', 'marked', 'outline']) map.addSource(id, { type: 'geojson', data: EMPTY, tolerance: 0 });
  map.addSource('pins', {
    type: 'geojson',
    data: EMPTY,
    cluster: true,
    ...FULL_CLUSTER,
    clusterProperties: Object.fromEntries(['events', ...SLOTS].map((p) => [p, ['+', ['get', p]]])),
  });

  /** Areas and lines go under the names of the background map. */
  const firstName = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  const color: ExpressionSpecification = ['get', 'color'];
  const selected: ExpressionSpecification = ['get', 'selected'];
  map.addLayer({
    id: 'areas', type: 'fill', source: 'areas',
    paint: { 'fill-color': color, 'fill-opacity': ['case', selected, 0.24, 0.13] },
  }, firstName);
  map.addLayer({
    id: 'area-edges', type: 'line', source: 'areas',
    layout: { 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': ['case', selected, 2.5, 1.5] },
  }, firstName);
  map.addLayer({
    id: 'path', type: 'line', source: 'path', filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { ...paint.path, 'line-width': 2.5 },
  }, firstName);
  map.addLayer({
    id: 'path-arrows', type: 'symbol', source: 'path', filter: ['==', ['geometry-type'], 'Point'],
    layout: {
      'icon-image': 'path-arrow', 'icon-rotate': ['get', 'bearing'], 'icon-rotation-alignment': 'map',
      'icon-allow-overlap': true, 'icon-ignore-placement': true,
    },
  });
  map.addLayer({
    id: 'area-names', type: 'symbol', source: 'area-names',
    layout: { 'text-field': ['get', 'name'], 'text-font': LABEL_FONT, 'text-size': 13, 'text-max-width': 8, 'text-variable-anchor': ['center', 'top', 'bottom'], 'text-radial-offset': 2 },
    paint: { ...paint['area-names'], 'text-halo-width': 1.5, 'text-opacity': 0.8 },
  });
  map.addLayer({
    id: 'pins', type: 'symbol', source: 'pins',
    layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-padding': 4, 'symbol-sort-key': ['get', 'events'] },
  });
  const names = {
    'text-field': ['get', 'name'] as ExpressionSpecification,
    'text-font': LABEL_FONT,
    'text-size': 13,
    'text-variable-anchor': ['top', 'right', 'left', 'bottom'] as ('top' | 'right' | 'left' | 'bottom')[],
    'text-radial-offset': ['get', 'gap'] as ExpressionSpecification,
  };
  map.addLayer({ id: 'pin-names', type: 'symbol', source: 'pins', layout: names, paint: { ...paint['pin-names'], 'text-halo-width': 1.75 } });
  // What the reader points at or picked stands above all others, also when it is part of a cluster.
  map.addLayer({
    id: 'marked', type: 'symbol', source: 'marked',
    layout: { ...names, 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'text-optional': false, 'text-allow-overlap': true },
    paint: { ...paint.marked, 'text-halo-width': 1.75 },
  });
  map.addLayer({
    id: 'candidates', type: 'circle', source: 'candidates',
    paint: { ...paint.candidates, 'circle-radius': 12, 'circle-stroke-width': 3 },
  });
  map.addLayer({
    id: 'candidate-labels', type: 'symbol', source: 'candidates',
    layout: { 'text-field': ['get', 'label'], 'text-font': LABEL_FONT, 'text-size': 12, 'text-allow-overlap': true },
    paint: paint['candidate-labels'],
  });

  const kind = (name: string): ExpressionSpecification => ['==', ['get', 'kind'], name];
  map.addLayer({ id: 'outline-fill', type: 'fill', source: 'outline', filter: kind('fill'), paint: { 'fill-color': color, 'fill-opacity': 0.18 } }, firstName);
  map.addLayer({
    id: 'outline-edge', type: 'line', source: 'outline', filter: kind('edge'),
    layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': 2.5 },
  });
  map.addLayer({
    id: 'outline-ahead', type: 'line', source: 'outline', filter: kind('ahead'),
    paint: { 'line-color': color, 'line-width': 2, 'line-dasharray': [2, 2] },
  });
  map.addLayer({
    id: 'outline-middles', type: 'circle', source: 'outline', filter: kind('middle'),
    paint: { ...paint['outline-middles'], 'circle-color': color, 'circle-radius': 3.5, 'circle-stroke-width': 1.5 },
  });
  map.addLayer({
    id: 'outline-corners', type: 'circle', source: 'outline', filter: kind('corner'),
    paint: { ...paint['outline-corners'], 'circle-radius': 6, 'circle-stroke-width': 2.5 },
  });
}

/** Everything under the pins is a picture, so the page also lists the same places as text. */
export default function MapCanvas({
  pins, coloring, only, rings, path, areas, candidates, selectedId, selectedAreaId, hoveredId, placing, outline, corner, fitKey,
  onHover, onSelect, onSelectArea, onPickCandidate, onPlace, onCorners, onCorner, onClose,
}: MapCanvasProps) {
  const t = useTranslations('map.canvas');
  const locale = useLocale();
  const theme: MapTheme = useIsDark() && RESTYLE_BASEMAP ? 'dark' : 'light';

  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  /** The style is loaded and has our layers. */
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<'webgl' | 'basemap' | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  /** Pins that the view leaves out. */
  const [outside, setOutside] = useState(0);
  /** The feature the tooltip is about, so that a slow answer for an earlier one is dropped. */
  const pointedAt = useRef<string | null>(null);
  const busy = placing || outline !== null;

  const drawnTheme = useRef(theme);
  const prepareStyle = useEffectEvent((style: StyleSpecification) => {
    drawnTheme.current = theme;
    return styleBasemap(style, locale, theme);
  });
  const prepareLayers = useEffectEvent((map: MapLibre) => {
    addLayers(map);
    setProblem(null);
    setReady(true);
  });

  const source = (id: string) => mapRef.current?.getSource<GeoJSONSource>(id);

  /** The corner or the middle of an edge within reach. */
  const grip = (map: MapLibre, at: { x: number; y: number }, touch: boolean) => {
    const d = touch ? REACH.touch : REACH.mouse;
    const box: [PointLike, PointLike] = [[at.x - d, at.y - d], [at.x + d, at.y + d]];
    const [hit] = map.queryRenderedFeatures(box, { layers: ['outline-corners'] });
    if (hit) return { kind: 'corner' as const, index: Number(hit.properties.index) };
    const [middle] = outline?.closed ? map.queryRenderedFeatures(box, { layers: ['outline-middles'] }) : [];
    return middle ? { kind: 'middle' as const, index: Number(middle.properties.index) } : null;
  };

  const addCorner = (map: MapLibre, { lat, lng }: Position) => {
    if (!outline || outline.corners.length >= MAX_CORNERS) return;
    const last = outline.corners.at(-1);
    // The second click of a double click lands on the corner that the first one set.
    if (last) {
      const [a, b] = [map.project(last), map.project([lng, lat])];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 5) return;
    }
    onCorners([...outline.corners, [lng, lat]]);
  };

  const handleClick = useEffectEvent(async (map: MapLibre, e: MapMouseEvent) => {
    const { lat, lng } = e.lngLat.wrap();
    if (placing) return onPlace({ lat, lng });
    if (!map.getLayer('pins')) return;
    if (outline) {
      const touch = !window.matchMedia('(hover: hover)').matches;
      const hit = grip(map, e.point, touch);
      if (outline.closed) return onCorner(hit?.kind === 'corner' ? hit.index : null);
      if (hit?.kind === 'corner' && hit.index === 0 && outline.corners.length >= MIN_CORNERS) return onClose();
      return addCorner(map, { lat, lng });
    }
    const [hit] = map.queryRenderedFeatures(e.point, { layers: ['candidates', 'marked', 'pins', 'areas'] });
    if (!hit) return onSelect(null);
    if (hit.layer.id === 'candidates') return onPickCandidate(Number(hit.properties.index));
    if (hit.layer.id === 'areas') return onSelectArea(String(hit.properties.id));
    if (!hit.properties.cluster) return onSelect(String(hit.properties.id));
    if (hit.geometry.type !== 'Point') return;
    const center = hit.geometry.coordinates as [number, number];
    const zoom = await source('pins')?.getClusterExpansionZoom(Number(hit.properties.cluster_id));
    map.easeTo({ center, zoom });
  });

  const handleDoubleClick = useEffectEvent((e: MapMouseEvent) => {
    if (!outline) return;
    e.preventDefault();
    if (!outline.closed && outline.corners.length >= MIN_CORNERS) onClose();
  });

  const handleKey = useEffectEvent((map: MapLibre, e: KeyboardEvent) => {
    if (e.key !== 'Enter' || (!placing && (!outline || outline.closed))) return;
    e.preventDefault();
    const { lat, lng } = map.getCenter().wrap();
    if (placing) onPlace({ lat, lng });
    else addCorner(map, { lat, lng });
  });

  /** Drags a corner; dragging the middle of an edge makes a new one there. */
  const handleGrab = useEffectEvent((map: MapLibre, e: MapMouseEvent | MapTouchEvent) => {
    const touch = 'touches' in e.originalEvent;
    if (!outline || (touch && (e.originalEvent as TouchEvent).touches.length > 1)) return;
    const hit = grip(map, e.point, touch);
    if (!hit) return;
    e.preventDefault();
    let corners = outline.corners;
    let index = hit.index;
    let moved = false;
    const move = (m: MapMouseEvent | MapTouchEvent) => {
      if (!moved && hit.kind === 'middle') {
        index += 1;
        corners = corners.toSpliced(index, 0, corners[hit.index]!);
      }
      moved = true;
      const { lat, lng } = m.lngLat.wrap();
      corners = corners.with(index, [lng, lat]);
      onCorners(corners);
    };
    const [moving, end] = touch ? (['touchmove', 'touchend'] as const) : (['mousemove', 'mouseup'] as const);
    map.on(moving, move);
    window.addEventListener(end, () => map.off(moving, move), { once: true });
  });

  const leave = () => {
    if (pointedAt.current === null) return;
    pointedAt.current = null;
    setTip(null);
    onHover(null);
  };
  /** `ahead` is where the pointer is while the outline is still open. */
  const drawOutline = (ahead?: Corner) => {
    const map = mapRef.current;
    if (!map?.getSource('outline')) return;
    if (!outline) return void source('outline')?.setData(EMPTY);
    const { corners, closed } = outline;
    const paint = { color: tokenColor(map, outline.color) };
    const last = corners.at(-1);
    source('outline')?.setData(collection<ReturnType<typeof point | typeof line | typeof polygon>>([
      ...(corners.length >= MIN_CORNERS ? [polygon(corners, { kind: 'fill', ...paint })] : []),
      ...(corners.length > 1 ? [line(closed ? [...corners, corners[0]!] : corners, { kind: 'edge', ...paint })] : []),
      ...(ahead && last ? [line([last, ahead], { kind: 'ahead', ...paint })] : []),
      ...(closed
        ? corners.map(([x, y], index) => {
            const [nx, ny] = corners[(index + 1) % corners.length]!;
            return point([(x + nx) / 2, (y + ny) / 2], { kind: 'middle', index, ...paint });
          })
        : []),
      ...corners.map((c, index) => point(c, { kind: 'corner', index, selected: index === corner, ...paint })),
    ]));
  };
  const handleMove = useEffectEvent(async (map: MapLibre, e: MapMouseEvent) => {
    if (!map.getLayer('pins') || !window.matchMedia('(hover: hover)').matches) return;
    const { lat, lng } = e.lngLat.wrap();
    if (outline) {
      map.getCanvas().style.cursor = grip(map, e.point, false) ? 'grab' : outline.closed ? '' : 'crosshair';
      if (!outline.closed) drawOutline([lng, lat]);
      return;
    }
    if (placing) return;
    const [hit] = map.queryRenderedFeatures(e.point, { layers: ['candidates', 'marked', 'pins', 'areas'] });
    map.getCanvas().style.cursor = hit ? 'pointer' : '';
    if (!hit || (hit.layer.id !== 'pins' && hit.layer.id !== 'marked')) return leave();
    const { cluster, cluster_id: clusterId, id } = hit.properties;
    const key = cluster ? `cluster:${clusterId}` : String(id);
    const { x, y } = e.point;
    if (pointedAt.current === key) return setTip((now) => now && { ...now, x, y });
    pointedAt.current = key;
    onHover(cluster ? null : key);
    let ids = [key];
    if (cluster) {
      const leaves = await source('pins')?.getClusterLeaves(Number(clusterId), Infinity, 0);
      ids = leaves?.map((f) => String(f.properties?.id)) ?? [];
    }
    if (pointedAt.current === key) setTip({ x, y, ids });
  });
  const handleLeave = useEffectEvent(leave);

  const countOutside = useEffectEvent(() => {
    const view = mapRef.current?.getBounds();
    if (view) setOutside(pins.filter((p) => !view.contains([p.lng, p.lat])).length);
  });

  const controlLabels = useEffectEvent(() => ({
    'Map.Title': t('title'),
    'NavigationControl.ZoomIn': t('zoomIn'),
    'NavigationControl.ZoomOut': t('zoomOut'),
    'AttributionControl.ToggleAttribution': t('credits'),
  }));

  // A new language needs new labels on the controls too, so it makes a new map.
  useEffect(() => {
    if (!container.current) return;
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: container.current,
        style: BASEMAP_STYLE,
        transformStyle: (_, style) => prepareStyle(style),
        center: [20, 45],
        zoom: 2,
        maxZoom: 16,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: false,
        fadeDuration: 120,
        locale: controlLabels(),
      });
    } catch {
      // No WebGL 2 here. The list beside the map still works.
      setProblem('webgl');
      return;
    }
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-left');
    map.addControl(new AttributionControl({ compact: true, customAttribution: EXTRA_ATTRIBUTION }), 'bottom-left');
    let hasStyle = false;
    let credits: ReturnType<typeof setTimeout> | undefined;
    map.on('style.load', () => {
      hasStyle = true;
      prepareLayers(map);
    });
    // On a phone the open credits cover a good part of the map. They stay behind their (i) button.
    map.once('load', () => {
      if (map.getContainer().clientWidth >= SMALL_MAP) return;
      credits = setTimeout(
        () => map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'),
        CREDITS_STAY_MS,
      );
    });
    // A tile that fails to load leaves a gap; without the style there is nothing to see.
    map.on('error', () => {
      if (!hasStyle) setProblem('basemap');
    });
    map.on('click', (e) => void handleClick(map, e));
    map.on('dblclick', (e) => handleDoubleClick(e));
    map.on('mousedown', (e) => handleGrab(map, e));
    map.on('touchstart', (e) => handleGrab(map, e));
    map.on('mousemove', (e) => void handleMove(map, e));
    map.on('mouseout', () => handleLeave());
    map.on('movestart', () => handleLeave());
    map.on('moveend', () => countOutside());
    map.getCanvas().addEventListener('keydown', (e) => handleKey(map, e));
    return () => {
      clearTimeout(credits);
      mapRef.current = null;
      map.remove();
      // Next keeps the page when the reader leaves it, and coming back makes a new map.
      setReady(false);
      setTip(null);
      pointedAt.current = null;
    };
  }, [locale]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || drawnTheme.current === theme) return;
    repaint(map, theme);
    drawnTheme.current = theme;
  }, [theme, ready]);

  const alone = path !== null;
  useEffect(() => {
    const map = mapRef.current;
    const pinSource = map?.getSource<GeoJSONSource>('pins');
    if (!map || !pinSource) return;
    const colors = alone ? null : coloring;
    const palette = partsOf(colors).map(({ token, pale }) => (pale ? '~' : '') + tokenColor(map, token));
    const look: PinKind = rings && !alone ? 'ring' : 'disc';
    const feature = (p: Pin, state: PinState) => {
      const parts = alone ? [1, 0] : partShares(p.events, colors, only);
      // On a path the number is an order, not a count. A single event is a dot without a number.
      const label = alone ? p.label : p.events.length > 1 ? String(p.events.length) : '';
      const radius = pinRadius(look, label, Number(label) || 1) + (state ? 6 : 2);
      return point([p.lng, p.lat], {
        id: p.id,
        // As the family wrote it, without the district and the province.
        name: splitPlaceText(p.title).name,
        icon: pinImageId(look, state, label, palette.map((c, i) => `${c}:${Math.round(parts[i]! * 100) / 100}`).join(';')),
        gap: (radius + 3) / 13,
        events: p.events.length,
        ...Object.fromEntries(SLOTS.map((slot, i) => [slot, parts[i] ?? 0])),
      });
    };

    const sum = (slot: string): ExpressionSpecification => ['to-string', ['/', ['round', ['*', ['get', slot], 100]], 100]];
    // The same id as `pinImageId`, put together by the map for each cluster.
    const cluster: ExpressionSpecification = [
      'concat', `${PIN_PREFIX}${look}-cluster||`, ['to-string', ['get', 'events']],
      ...palette.flatMap((c, i) => [`${i ? ';' : '|'}${c}:`, sum(`c${i}`)]),
    ];
    map.setLayoutProperty('pins', 'icon-image', ['case', ['has', 'point_count'], cluster, ['get', 'icon']] satisfies ExpressionSpecification);
    pinSource.setClusterOptions({ cluster: !alone, ...FULL_CLUSTER });
    pinSource.setData(collection(pins.map((p) => feature(p, ''))));

    const marked = pins.filter((p) => p.id === selectedId || p.id === hoveredId).map((p) => feature(p, p.id === selectedId ? 'selected' : 'hover'));
    map.getSource<GeoJSONSource>('marked')?.setData(collection(marked));
    map.setFilter('pin-names', ['all', ['!', ['has', 'point_count']], ['!', ['in', ['get', 'id'], ['literal', marked.map((m) => m.properties.id as string)]]]]);
  }, [pins, coloring, only, rings, alone, selectedId, hoveredId, theme, ready]);

  useEffect(() => {
    const legs = path?.slice(1).map((to, i) => curve(path[i]!, to)) ?? [];
    source('path')?.setData(collection([
      ...legs.map((leg) => line(leg)),
      ...legs.map((leg) => {
        const middle = leg.length >> 1;
        const [[x1, y1], [x2, y2]] = [leg[middle - 1]!, leg[middle + 1]!];
        const bearing = (Math.atan2((x2 - x1) * Math.cos((y1 * Math.PI) / 180), y2 - y1) * 180) / Math.PI;
        return point(leg[middle]!, { bearing });
      }),
    ]));
  }, [path, ready]);

  const editedArea = outline?.areaId;
  useEffect(() => {
    const map = mapRef.current;
    if (!map?.getSource('areas')) return;
    // Small ones on top, or they could not be clicked.
    const drawn = areas.filter((a) => a.id !== editedArea).sort((a, b) => areaSize(b.corners) - areaSize(a.corners));
    source('areas')?.setData(collection(
      drawn.map((a) => polygon(a.corners, { id: a.id, color: tokenColor(map, `--group-${a.color}`), selected: a.id === selectedAreaId })),
    ));
    const pinned = new Set(pins.map((p) => p.id));
    source('area-names')?.setData(collection(
      drawn.flatMap((a) => {
        const center = areaCenter(a.corners);
        // The pin in the middle already has a name.
        return pinned.has(spotId(center)) ? [] : [point([center.lng, center.lat], { name: a.name })];
      }),
    ));
  }, [areas, pins, selectedAreaId, editedArea, theme, ready]);

  const showOutline = useEffectEvent(() => drawOutline());
  useEffect(() => {
    showOutline();
    if (!outline && mapRef.current) mapRef.current.getCanvas().style.cursor = '';
  }, [outline, corner, theme, ready]);

  useEffect(() => {
    source('candidates')?.setData(collection(candidates.map((c, index) => point([c.lng, c.lat], { index, label: c.label }))));
  }, [candidates, ready]);

  const show = (corners: readonly Corner[], maxZoom: number) => {
    const bounds = new LngLatBounds();
    for (const c of corners) bounds.extend(c);
    // More room at the top, where the bar for drawing is.
    if (corners.length > 0) mapRef.current?.fitBounds(bounds, { padding: { top: 72, bottom: 48, left: 56, right: 56 }, maxZoom });
  };
  const cornersOf = (points: readonly Position[]) => points.map((p): Corner => [p.lng, p.lat]);
  const fit = useEffectEvent(() => {
    if (candidates.length > 0) show(cornersOf(candidates), 9);
    else if (alone) show(cornersOf(pins), 9);
    else if (pins.length > 0) show(cornersOf(mainPart(pins, (p) => p.events.length)), 9);
    else show(areas.flatMap((a) => a.corners), 9);
  });
  useEffect(() => {
    if (ready) fit();
  }, [ready, fitKey]);

  // A place picked in the list may be outside the view.
  const showSelected = useEffectEvent((id: string) => {
    const map = mapRef.current;
    const pin = pins.find((p) => p.id === id);
    if (!map || !pin) return;
    if (map.getZoom() < 7 || !map.getBounds().contains([pin.lng, pin.lat])) {
      map.easeTo({ center: [pin.lng, pin.lat], zoom: Math.max(map.getZoom(), 7) });
    }
  });
  useEffect(() => {
    if (ready && selectedId) showSelected(selectedId);
  }, [ready, selectedId]);

  // On a phone the form takes a part of the map when an outline is done.
  const showDone = useEffectEvent(() => {
    const map = mapRef.current;
    if (!map || !outline || map.getContainer().clientWidth >= SMALL_MAP) return;
    map.resize();
    show(outline.corners, map.getMaxZoom());
  });
  const done = outline?.closed === true;
  useEffect(() => {
    if (ready && done) showDone();
  }, [ready, done]);

  const showArea = useEffectEvent((id: string) => show(areas.find((a) => a.id === id)?.corners ?? [], 11));
  useEffect(() => {
    if (ready && selectedAreaId) showArea(selectedAreaId);
  }, [ready, selectedAreaId]);

  useEffect(() => {
    if (ready) countOutside();
  }, [ready, pins]);

  const tipPins = tip && !busy ? pins.filter((p) => tip.ids.includes(p.id)) : [];
  return (
    <div
      className={cn(
        'group/map absolute inset-0 text-foreground',
        MAP_THEME_CLASS,
        placing && '[&_.maplibregl-canvas-container]:cursor-crosshair!',
      )}
      data-ready={ready || undefined}
    >
      {/* MapLibre adds its own class here, so this className must never change.
          Its controls take the dark theme's colors in globals.css. */}
      <div ref={container} className="map-canvas size-full bg-muted pointer-coarse:[&_.maplibregl-ctrl-group_button]:size-11!" />
      {(placing || outline?.closed === false) && (
        // Marks where Enter puts the pin or the corner.
        <div
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-1/2 hidden size-6 -translate-1/2 group-has-[canvas:focus-visible]/map:block before:absolute before:inset-x-0 before:top-1/2 before:h-0.5 before:-translate-y-1/2 before:bg-foreground after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-foreground"
        />
      )}
      {tip && tipPins.length > 0 && <MapTooltip x={tip.x} y={tip.y} pins={tipPins} coloring={alone ? null : coloring} only={only} />}
      {outside > 0 && !busy && !problem && (
        <Button
          variant="outline"
          size="sm"
          className="absolute top-2.5 right-2.5 bg-card shadow-sm max-md:h-11 dark:bg-card dark:hover:bg-accent"
          onClick={() => show(cornersOf(pins), 9)}
        >
          {t('showOutside', { count: outside })}
        </Button>
      )}
      {problem && (
        <p role="status" className="absolute inset-x-4 top-4 mx-auto max-w-md rounded-lg border bg-card px-4 py-3 text-sm shadow-md">
          {t(problem === 'webgl' ? 'noWebgl' : 'noBasemap')}
        </p>
      )}
    </div>
  );
}
