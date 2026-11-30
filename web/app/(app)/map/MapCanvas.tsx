'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import { GeoJSONSource, Map as MapLibreMap, Marker, setWorkerUrl } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { Feature, FeatureCollection, Point } from 'geojson';
import type { MapItem } from '@/lib/mapData';
import styles from './map.module.css';

setWorkerUrl('/maplibre-gl-worker.mjs');
const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
const SOURCE_ID = 'upto-map-items';
const CATEGORY_TOKENS: Record<string, string> = {
  food: '--up-cat-food-accent', clubs: '--up-cat-clubs-accent', trips: '--up-cat-trips-accent',
  tabling: '--up-cat-tabling-accent', career: '--up-cat-career-accent', study: '--up-cat-study-accent',
  reslife: '--up-cat-reslife-accent', sports: '--up-cat-sports-accent', volunteer: '--up-cat-volunteer-accent',
  speakers: '--up-cat-speakers-accent', invite: '--up-cat-invite-accent',
};

type MapProperties = { itemId: string; kind: 'event' | 'drop'; title: string; subtitle: string; category: string; cluster?: boolean; cluster_id?: number; point_count?: number };
type MapFeature = Feature<Point, MapProperties>;

function toCollection(items: MapItem[]): FeatureCollection<Point, MapProperties> {
  return {
    type: 'FeatureCollection',
    features: items.map((item) => {
      const event = item.kind === 'event' ? item.event : null;
      const drop = item.kind === 'drop' ? item.drop : null;
      const rawCategory = event?.category ?? (drop?.category.toLowerCase() as string | undefined) ?? 'invite';
      const category = rawCategory === 'free_food' ? 'food' : rawCategory;
      return {
        type: 'Feature',
        id: `${item.kind}-${item.id}`,
        geometry: { type: 'Point', coordinates: [item.lng, item.lat] },
        properties: {
          itemId: item.id,
          kind: item.kind,
          title: event?.title ?? drop?.text ?? '',
          subtitle: event?.timeLabel ?? (drop ? `${drop.hereCount} here · ${drop.goneCount} gone` : ''),
          category: category ?? 'invite',
        },
      };
    }),
  };
}

function getSurfaceColor(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--up-surface-map').trim();
}

function colorRgb(color: string): [number, number, number] | null {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = color;
  const normalized = context.fillStyle;
  const match = normalized.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function blendTowardSurface(color: unknown, surface: string): string {
  if (typeof color !== 'string') return surface;
  const sourceRgb = colorRgb(color);
  const surfaceRgb = colorRgb(surface);
  if (!sourceRgb || !surfaceRgb) return surface;
  const blended = sourceRgb.map((value, index) => Math.round(value * 0.3 + surfaceRgb[index]! * 0.7));
  return `rgb(${blended[0]}, ${blended[1]}, ${blended[2]})`;
}

function harmonizeStyle(map: MapLibreMap) {
  const surface = getSurfaceColor();
  if (!surface) return;
  for (const layer of map.getStyle().layers) {
    const id = layer.id.toLowerCase();
    if (layer.type === 'background' && layer.paint?.['background-color']) {
      map.setPaintProperty(layer.id, 'background-color', surface);
    } else if ((id.includes('water') || id.includes('landuse') || id.includes('landcover')) && layer.type === 'fill') {
      const original = layer.paint?.['fill-color'];
      if (original !== undefined) map.setPaintProperty(layer.id, 'fill-color', blendTowardSurface(original, surface));
    }
  }
}

function makePin(item: MapItem, onSelect: () => void): HTMLButtonElement {
  const rawCategory = item.kind === 'event' ? item.event.category ?? 'invite' : item.drop.category.toLowerCase();
  const category = rawCategory === 'free_food' ? 'food' : rawCategory;
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = `${styles.mapPin} ${item.kind === 'drop' ? styles.dropPin : ''}`;
  pin.setAttribute('aria-label', item.kind === 'event' ? `View ${item.event.title}` : `View drop: ${item.drop.text}`);
  pin.style.setProperty('--pin-accent', `var(${CATEGORY_TOKENS[category] ?? '--up-cat-invite-accent'})`);
  const tile = document.createElement('span');
  tile.className = styles.pinTile;
  tile.textContent = item.kind === 'drop' ? '•' : category === 'food' ? '♨' : category === 'sports' ? '⚽' : category === 'career' ? '▣' : '✦';
  const title = document.createElement('span');
  title.className = styles.pinTitle;
  title.textContent = item.kind === 'event' ? item.event.title : item.drop.text;
  const subtitle = document.createElement('span');
  subtitle.className = styles.pinSubtitle;
  subtitle.textContent = item.kind === 'event' ? item.event.timeLabel : `${item.drop.hereCount} here · ${item.drop.goneCount} gone`;
  pin.append(tile, title, subtitle);
  pin.addEventListener('click', (event) => { event.stopPropagation(); onSelect(); });
  return pin;
}

function makeCluster(titleText: string, count: number, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = styles.clusterPin;
  button.setAttribute('aria-label', `${titleText}, and ${Math.max(0, count - 1)} more`);
  const title = document.createElement('span');
  title.className = styles.clusterTitle;
  title.textContent = titleText;
  const more = document.createElement('span');
  more.className = styles.clusterMore;
  more.textContent = `+${Math.max(0, count - 1)} more`;
  button.append(title, more);
  button.addEventListener('click', (event) => { event.stopPropagation(); onClick(); });
  return button;
}

interface MapCanvasProps {
  items: MapItem[];
  selectedId: string | null;
  onSelect: (item: MapItem) => void;
  onClusterItems: (items: MapItem[]) => void;
}

export default function MapCanvas({ items, selectedId, onSelect, onClusterItems }: MapCanvasProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const itemMap = useRef(new Map<string, MapItem>());
  const selectRef = useRef(onSelect);
  const clusterRef = useRef(onClusterItems);
  const markersRef = useRef(new Map<string, Marker>());
  const syncingRef = useRef(false);
  const dataRef = useRef<FeatureCollection<Point, MapProperties>>(toCollection(items));

  useEffect(() => { itemMap.current = new Map(items.map((item) => [item.id, item])); dataRef.current = toCollection(items); mapRef.current?.getSource(SOURCE_ID) && (mapRef.current.getSource(SOURCE_ID) as GeoJSONSource).setData(dataRef.current); }, [items]);
  useEffect(() => { selectRef.current = onSelect; clusterRef.current = onClusterItems; }, [onSelect, onClusterItems]);
  useEffect(() => {
    const item = items.find((candidate) => candidate.id === selectedId);
    if (item && mapRef.current) mapRef.current.flyTo({ center: [item.lng, item.lat], zoom: Math.max(mapRef.current.getZoom(), 16.5), essential: true });
  }, [items, selectedId]);

  useEffect(() => {
    if (!container.current) return;
    const map = new MapLibreMap({
      container: container.current,
      style: STYLE_URL,
      center: [-121.939, 37.3496],
      zoom: 15.5,
    });
    mapRef.current = map;

    const syncMarkers = async () => {
      if (syncingRef.current || !map.isStyleLoaded() || !map.getSource(SOURCE_ID)) return;
      syncingRef.current = true;
      try {
      const next = new Set<string>();
      const source = map.getSource(SOURCE_ID) as GeoJSONSource;
      const features = map.querySourceFeatures(SOURCE_ID) as unknown as MapFeature[];
      for (const feature of features) {
        const point = feature.geometry.coordinates;
        const props = feature.properties;
        if (!props) continue;
        if (props.cluster) {
          const clusterId = Number(props.cluster_id);
          const key = `cluster-${clusterId}`;
          next.add(key);
          if (markersRef.current.has(key)) continue;
          const count = Number(props.point_count ?? 1);
          const leaves = await source.getClusterLeaves(clusterId, count, 0);
          const resolved = leaves.map((leaf) => itemMap.current.get(String(leaf.properties?.itemId))).filter((item): item is MapItem => Boolean(item));
          const top = resolved.find((item) => item.kind === 'event') ?? resolved[0];
          if (!top) continue;
          const title = top.kind === 'event' ? top.event.title : top.drop.text;
          const button = makeCluster(title, count, () => {
            const currentZoom = map.getZoom();
            void source.getClusterExpansionZoom(clusterId).then((zoom) => {
              if (zoom > currentZoom + 0.25 && zoom <= map.getMaxZoom()) map.easeTo({ center: point as [number, number], zoom });
              else clusterRef.current(resolved);
            });
          });
          markersRef.current.set(key, new Marker({ element: button, anchor: 'bottom' }).setLngLat(point as [number, number]).addTo(map));
        } else {
          const id = String(props.itemId);
          const item = itemMap.current.get(id);
          if (!item) continue;
          const key = `item-${id}`;
          next.add(key);
          const existing = markersRef.current.get(key);
          if (existing) continue;
          const pin = makePin(item, () => selectRef.current(item));
          markersRef.current.set(key, new Marker({ element: pin, anchor: 'bottom' }).setLngLat(point as [number, number]).addTo(map));
        }
      }
      for (const [key, marker] of markersRef.current) {
        if (!next.has(key)) { marker.remove(); markersRef.current.delete(key); }
      }
      } finally {
        syncingRef.current = false;
      }
    };

    map.on('load', () => {
      harmonizeStyle(map);
      const rootStyle = getComputedStyle(document.documentElement);
      const tapTarget = Number.parseFloat(rootStyle.getPropertyValue('--up-size-tap-target'));
      const hairline = Number.parseFloat(rootStyle.getPropertyValue('--up-stroke-hairline'));
      const clusterSurface = rootStyle.getPropertyValue('--up-surface-sheet').trim();
      const clusterStroke = rootStyle.getPropertyValue('--up-text').trim();
      map.addSource(SOURCE_ID, { type: 'geojson', data: dataRef.current, cluster: true, clusterRadius: tapTarget, clusterMaxZoom: 18 });
      map.addLayer({
        id: 'upto-map-clusters', type: 'circle', source: SOURCE_ID, filter: ['has', 'point_count'],
        paint: { 'circle-color': clusterSurface, 'circle-stroke-color': clusterStroke, 'circle-stroke-width': hairline, 'circle-radius': tapTarget / 2 },
      });
      map.on('render', () => { void syncMarkers(); });
      void syncMarkers();
      const initialSelection = items.find((item) => item.id === selectedId);
      if (initialSelection) map.flyTo({ center: [initialSelection.lng, initialSelection.lat], zoom: Math.max(map.getZoom(), 16.5), essential: true });
    });

    const observer = new ResizeObserver(() => map.resize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      for (const marker of markersRef.current.values()) marker.remove();
      markersRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  return <div className={styles.mapCanvas} ref={container} aria-label="Interactive map of Santa Clara University" />;
}
