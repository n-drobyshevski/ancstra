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
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useLocale, useTranslations } from 'next-intl';
import { BASEMAP_STYLE, EXTRA_ATTRIBUTION, LABEL_FONT } from '@/lib/map/basemap';
import type { Pin } from '@/lib/map/pins';
import { parsePlaceText } from '@/lib/map/place-text';
import { cn } from '@/lib/utils';

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString());

export interface CandidatePin {
  lat: number;
  lng: number;
  label: string;
}

export interface MapCanvasProps {
  pins: readonly Pin[];
  /** Set while one person's life is shown: pins stand alone, joined by a line. */
  path: readonly [number, number][] | null;
  /** Places to choose from for a name that fits several. */
  candidates: readonly CandidatePin[];
  selectedId: string | null;
  /** The next click sets a pin. */
  placing: boolean;
  /** When this changes, the map moves to show everything drawn. */
  fitKey: string;
  onSelect: (pinId: string | null) => void;
  onPickCandidate: (index: number) => void;
  onPlace: (position: { lat: number; lng: number }) => void;
}

const EMPTY = { type: 'FeatureCollection' as const, features: [] };
const point = (lng: number, lat: number, properties: Record<string, unknown>) => ({
  type: 'Feature' as const,
  geometry: { type: 'Point' as const, coordinates: [lng, lat] },
  properties,
});

/** A design token as rgb(). The tokens are oklch, which WebGL styles can't read. */
function tokenColor(map: MapLibre, token: string): string {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#4b5bb5';
  ctx.fillStyle = getComputedStyle(map.getContainer()).getPropertyValue(token).trim();
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/** Place names in the reader's language where the map has them. */
function localizeLabels(map: MapLibre, locale: string) {
  for (const layer of map.getStyle().layers) {
    if (layer.type !== 'symbol' || !JSON.stringify(layer.layout?.['text-field'] ?? '').includes('name')) continue;
    map.setLayoutProperty(layer.id, 'text-field', ['coalesce', ['get', `name:${locale}`], ['get', 'name']]);
  }
}

function addLayers(map: MapLibre) {
  const primary = tokenColor(map, '--primary');
  const onPrimary = tokenColor(map, '--primary-foreground');
  const surface = tokenColor(map, '--background');
  const ink = tokenColor(map, '--foreground');
  const accent = tokenColor(map, '--tree-coloring-surname-border');

  map.addSource('path', { type: 'geojson', data: EMPTY });
  map.addSource('pins', {
    type: 'geojson',
    data: EMPTY,
    cluster: true,
    clusterRadius: 44,
    clusterMaxZoom: 13,
    clusterProperties: { events: ['+', ['get', 'events']] },
  });
  map.addSource('candidates', { type: 'geojson', data: EMPTY });

  map.addLayer({
    id: 'path',
    type: 'line',
    source: 'path',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': accent, 'line-width': 2.5, 'line-dasharray': [2, 1.6] },
  });

  const isCluster: ExpressionSpecification = ['has', 'point_count'];
  const events: ExpressionSpecification = ['get', 'events'];
  map.addLayer({
    id: 'clusters',
    type: 'circle',
    source: 'pins',
    filter: isCluster,
    paint: {
      'circle-color': primary,
      'circle-radius': ['interpolate', ['linear'], ['sqrt', events], 1, 15, 10, 24, 30, 36],
      'circle-stroke-color': primary,
      'circle-stroke-opacity': 0.28,
      'circle-stroke-width': 6,
    },
  });
  map.addLayer({
    id: 'pins',
    type: 'circle',
    source: 'pins',
    filter: ['!', isCluster],
    paint: {
      'circle-color': primary,
      'circle-radius': ['interpolate', ['linear'], ['sqrt', events], 1, 9, 10, 20, 30, 30],
      'circle-stroke-color': ['case', ['get', 'selected'], ink, surface],
      'circle-stroke-width': ['case', ['get', 'selected'], 3, 2],
    },
  });
  map.addLayer({
    id: 'pin-labels',
    type: 'symbol',
    source: 'pins',
    layout: {
      'text-field': ['case', isCluster, ['to-string', events], ['get', 'label']],
      'text-font': LABEL_FONT,
      'text-size': 12,
      'text-allow-overlap': true,
      // Names on the background map stay clear of the pin.
      'text-padding': 10,
    },
    paint: { 'text-color': onPrimary },
  });
  map.addLayer({
    id: 'pin-names',
    type: 'symbol',
    source: 'pins',
    filter: ['!', isCluster],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 13,
      'text-variable-anchor': ['top', 'right', 'left', 'bottom'],
      'text-radial-offset': 1.3,
    },
    paint: { 'text-color': ink, 'text-halo-color': surface, 'text-halo-width': 1.5 },
  });
  map.addLayer({
    id: 'candidates',
    type: 'circle',
    source: 'candidates',
    paint: { 'circle-color': surface, 'circle-radius': 12, 'circle-stroke-color': accent, 'circle-stroke-width': 3 },
  });
  map.addLayer({
    id: 'candidate-labels',
    type: 'symbol',
    source: 'candidates',
    layout: { 'text-field': ['get', 'label'], 'text-font': LABEL_FONT, 'text-size': 12, 'text-allow-overlap': true },
    paint: { 'text-color': ink },
  });
}

/** Everything under the pins is a picture, so the page also lists the same places as text. */
export default function MapCanvas({
  pins, path, candidates, selectedId, placing, fitKey, onSelect, onPickCandidate, onPlace,
}: MapCanvasProps) {
  const t = useTranslations('map.canvas');
  const locale = useLocale();

  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  /** The style is loaded and has our layers. */
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<'webgl' | 'basemap' | null>(null);

  const prepareStyle = useEffectEvent((map: MapLibre) => {
    localizeLabels(map, locale);
    addLayers(map);
    setProblem(null);
    setReady(true);
  });

  const handleClick = useEffectEvent(async (map: MapLibre, e: MapMouseEvent) => {
    if (placing) {
      const { lat, lng } = e.lngLat.wrap();
      onPlace({ lat, lng });
      return;
    }
    if (!map.getLayer('pins')) return;
    const [hit] = map.queryRenderedFeatures(e.point, { layers: ['candidates', 'pins', 'clusters'] });
    if (!hit) return onSelect(null);
    if (hit.layer.id === 'candidates') return onPickCandidate(Number(hit.properties.index));
    if (hit.layer.id === 'pins') return onSelect(String(hit.properties.id));
    const source = map.getSource<GeoJSONSource>('pins');
    if (!source || hit.geometry.type !== 'Point') return;
    const [lng, lat] = hit.geometry.coordinates as [number, number];
    const zoom = await source.getClusterExpansionZoom(Number(hit.properties.cluster_id));
    map.easeTo({ center: [lng, lat], zoom });
  });

  const controlLabels = useEffectEvent(() => ({
    'Map.Title': t('title'),
    'NavigationControl.ZoomIn': t('zoomIn'),
    'NavigationControl.ZoomOut': t('zoomOut'),
    'AttributionControl.ToggleAttribution': t('credits'),
  }));

  useEffect(() => {
    if (!container.current) return;
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: container.current,
        style: BASEMAP_STYLE,
        center: [20, 45],
        zoom: 2,
        maxZoom: 16,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: false,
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
    map.on('style.load', () => {
      hasStyle = true;
      prepareStyle(map);
    });
    // A tile that fails to load leaves a gap; without the style there is nothing to see.
    map.on('error', () => {
      if (!hasStyle) setProblem('basemap');
    });
    map.on('click', (e) => void handleClick(map, e));
    const pointer = (on: boolean) => () => {
      map.getCanvas().style.cursor = on ? 'pointer' : '';
    };
    for (const layer of ['pins', 'clusters', 'candidates']) {
      map.on('mouseenter', layer, pointer(true));
      map.on('mouseleave', layer, pointer(false));
    }
    return () => {
      mapRef.current = null;
      map.remove();
      // Next keeps the page when the reader leaves it, and coming back makes a new map.
      setReady(false);
    };
  }, []);

  const alone = path !== null;
  useEffect(() => {
    const map = mapRef.current;
    const source = map?.getSource<GeoJSONSource>('pins');
    if (!map || !source) return;
    source.setClusterOptions({ cluster: !alone, clusterRadius: 44, clusterMaxZoom: 13 });
    source.setData({
      type: 'FeatureCollection',
      features: pins.map((p) =>
        point(p.lng, p.lat, {
          id: p.id, label: p.label, selected: p.id === selectedId,
          // As the family wrote it, without the district and the province.
          name: parsePlaceText(p.title).settlement ?? p.title,
          // On a path every stop has the same size: the number is an order, not a count.
          events: alone ? 4 : p.events.length,
        }),
      ),
    });
    map.getSource<GeoJSONSource>('path')?.setData(
      path && path.length > 1
        ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path.map((c) => [...c]) } }
        : EMPTY,
    );
  }, [pins, path, alone, selectedId, ready]);

  useEffect(() => {
    mapRef.current?.getSource<GeoJSONSource>('candidates')?.setData({
      type: 'FeatureCollection',
      features: candidates.map((c, index) => point(c.lng, c.lat, { index, label: c.label })),
    });
  }, [candidates, ready]);

  const fit = useEffectEvent(() => {
    const map = mapRef.current;
    const shown = candidates.length > 0 ? candidates : pins;
    if (!map || shown.length === 0) return;
    const bounds = new LngLatBounds();
    for (const p of shown) bounds.extend([p.lng, p.lat]);
    map.fitBounds(bounds, { padding: 56, maxZoom: 9 });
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

  return (
    <div className={cn('absolute inset-0', placing && '[&_.maplibregl-canvas-container]:cursor-crosshair!')} data-ready={ready || undefined}>
      {/* MapLibre adds its own class here, so this className must never change.
          `light` because the background map is light in both themes. */}
      <div ref={container} className="map-canvas light size-full bg-muted pointer-coarse:[&_.maplibregl-ctrl-group_button]:size-11!" />
      {problem && (
        <p role="status" className="absolute inset-x-4 top-4 mx-auto max-w-md rounded-lg border bg-card px-4 py-3 text-sm shadow-md">
          {t(problem === 'webgl' ? 'noWebgl' : 'noBasemap')}
        </p>
      )}
    </div>
  );
}
