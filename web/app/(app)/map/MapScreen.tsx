'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CampusEvent } from '@upto/contracts';
import { DetailPane } from '@/components';
import { getMapItems, type MapItem } from '@/lib/mapData';
import styles from './map.module.css';

const MapCanvas = dynamic(() => import('./MapCanvas'), { ssr: false, loading: () => <div className={styles.mapLoading} aria-label="Loading map" /> });

const CATEGORY_TOKENS: Record<string, string> = {
  food: '--up-cat-food-accent', clubs: '--up-cat-clubs-accent', trips: '--up-cat-trips-accent',
  tabling: '--up-cat-tabling-accent', career: '--up-cat-career-accent', study: '--up-cat-study-accent',
  reslife: '--up-cat-reslife-accent', sports: '--up-cat-sports-accent', volunteer: '--up-cat-volunteer-accent',
  speakers: '--up-cat-speakers-accent', invite: '--up-cat-invite-accent',
};

function itemTitle(item: MapItem) { return item.kind === 'event' ? item.event.title : item.drop.text; }
function itemCategory(item: MapItem) { return item.kind === 'event' ? item.event.category ?? 'invite' : item.drop.category.toLowerCase(); }
function CategoryTile({ item, compact = false }: { item: MapItem; compact?: boolean }) {
  const rawCategory = itemCategory(item);
  const category = rawCategory === 'free_food' ? 'food' : rawCategory;
  const symbol = item.kind === 'drop' ? '•' : ({ food: '♨', sports: '⚽', clubs: '♧', career: '▣', study: '▤', volunteer: '♡' } as Record<string, string>)[category] ?? '✦';
  return <span className={`${styles.categoryTile} ${compact ? styles.compactTile : ''} ${item.kind === 'drop' ? styles.dropTile : ''}`} style={{ '--tile-accent': `var(${CATEGORY_TOKENS[category] ?? '--up-cat-invite-accent'})` } as React.CSSProperties} aria-hidden="true">{symbol}</span>;
}

function ItemRow({ item, onSelect }: { item: MapItem; onSelect: () => void }) {
  const metadata = item.kind === 'event'
    ? [item.event.timeLabel, item.event.signup.label].filter(Boolean).join(' · ')
    : `${item.drop.category.replace('_', ' ')} · ${item.drop.hereCount} here · ${item.drop.goneCount} gone`;
  return (
    <button className={styles.listRow} type="button" onClick={onSelect} aria-label={`View ${itemTitle(item)}`}>
      <CategoryTile item={item} />
      <span className={styles.rowText}>
        <span className={styles.rowTitle}>{itemTitle(item)}</span>
        <span className={styles.rowMetadata}>{metadata}</span>
      </span>
      <span className={styles.chevron} aria-hidden="true">›</span>
    </button>
  );
}

function DropDetail({ item, onBack, mobile }: { item: Extract<MapItem, { kind: 'drop' }>; onBack?: () => void; mobile: boolean }) {
  return (
    <aside className={`${styles.dropDetail} ${mobile ? styles.mobileDetail : ''}`} aria-label="Drop details">
      {onBack ? <button className={styles.backButton} type="button" onClick={onBack}>‹ Back</button> : null}
      <p className={styles.detailEyebrow}>DROP · {item.drop.category.replace('_', ' ')}</p>
      <h2>{item.drop.text}</h2>
      <p className={styles.detailLocation}>{item.drop.author.username} · {item.drop.isActive ? 'Here now' : 'No longer active'}</p>
      <p className={styles.dropCounts}>{item.drop.hereCount} here <span aria-hidden="true">·</span> {item.drop.goneCount} gone</p>
    </aside>
  );
}

export default function MapScreen() {
  const [items, setItems] = useState<MapItem[]>([]);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [clusterItemIds, setClusterItemIds] = useState<string[] | null>(null);

  useEffect(() => {
    let active = true;
    getMapItems().then((data) => { if (active) setItems(data); }).catch((error: unknown) => {
      if (active) setLoadError(error instanceof Error ? error.message : 'Could not load map data.');
    });
    return () => { active = false; };
  }, []);

  const filteredItems = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    const matched = !term ? items : items.filter((item) => {
      const searchable = item.kind === 'event'
        ? [item.event.title, item.event.location, item.event.organizer]
        : [item.drop.text, item.drop.author.username, item.drop.category];
      return searchable.some((value) => value?.toLocaleLowerCase().includes(term));
    });
    return clusterItemIds ? matched.filter((item) => clusterItemIds.includes(item.id)) : matched;
  }, [clusterItemIds, items, query]);

  const selected = items.find((item) => item.id === selectedId) ?? null;
  const selectItem = useCallback((item: MapItem) => {
    setSelectedId(item.id);
    setMobileDetailOpen(true);
  }, []);
  const closeDetails = useCallback(() => setMobileDetailOpen(false), []);
  const showClusterItems = useCallback((clusterItems: MapItem[]) => {
    setClusterItemIds(clusterItems.map((item) => item.id));
    setCollapsed(false);
  }, []);

  return (
    <section className={styles.mapScreen} aria-label="Campus map">
      <MapCanvas items={filteredItems} selectedId={selectedId} onSelect={selectItem} onClusterItems={showClusterItems} />
      <section className={`${styles.searchPanel} ${collapsed ? styles.panelCollapsed : ''}`} aria-label="Map search and results">
        <header className={styles.panelHeader}>
          <h1>Search the map</h1>
          <button className={styles.collapseButton} type="button" aria-label={collapsed ? 'Expand map list' : 'Collapse map list'} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>−</button>
        </header>
        {!collapsed ? <>
          <label className={styles.searchLabel}>
            <span aria-hidden="true">⌕</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" aria-label="Search loaded map data" />
          </label>
          <p className={styles.localFilterNote}>Searches loaded map data</p>
          <h2 className={styles.listHeading}>{clusterItemIds ? 'CLUSTER ITEMS' : 'ON THE MAP'} <span>{filteredItems.length}</span></h2>
          {clusterItemIds ? <button className={styles.showAllButton} type="button" onClick={() => setClusterItemIds(null)}>Show all map results</button> : null}
          {loadError ? <p className={styles.errorMessage}>{loadError}</p> : null}
          <div className={styles.resultList}>
            {filteredItems.map((item) => <ItemRow key={`${item.kind}-${item.id}`} item={item} onSelect={() => selectItem(item)} />)}
            {!filteredItems.length && !loadError ? <p className={styles.emptyState}>No map results match that search.</p> : null}
          </div>
        </> : null}
      </section>

      {selected ? (
        <div className={`${styles.detailOverlay} ${mobileDetailOpen ? styles.mobileDetailOpen : ''}`}>
          {selected.kind === 'event'
            ? <DetailPane event={selected.event as CampusEvent} onBack={closeDetails} mobile />
            : <DropDetail item={selected} onBack={closeDetails} mobile />}
        </div>
      ) : null}
    </section>
  );
}
