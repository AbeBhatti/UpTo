'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { CampusEvent, EventWindow, ListEventsQuery } from '@upto/contracts';
import { DetailPane, EventRow, SectionHeader } from '@/components';
import { getDiscoverData } from '@/lib/events';
import styles from './discover.module.css';

type ShowFilter = NonNullable<ListEventsQuery['filter']>;

/** A server window, or 'upcoming': no window, so every live and upcoming event. */
export type DiscoverWhen = EventWindow | 'upcoming';

interface DiscoverViewProps {
  events: CampusEvent[];
  now: string;
  counts: Record<string, number>;
  total: number;
  nextCursor: string | null;
  error: string;
  when: DiscoverWhen;
  filter: ShowFilter;
  q: string;
  initialEventId: string;
}

const WINDOW_OPTIONS: { value: DiscoverWhen; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'now', label: 'Now' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'quarter', label: 'This quarter' },
  { value: 'past', label: 'Past' },
];

// The SHOW ME rail is the contract's ListEventsQuery.filter, Clubs included:
// it filters events by their category. Club pages and following are what
// this week's scope leaves out, not this filter.
const SHOW_OPTIONS: { value: ShowFilter; label: string }[] = [
  { value: 'all', label: 'All events' },
  { value: 'free_food', label: 'Free food' },
  { value: 'clubs', label: 'Clubs' },
  { value: 'active', label: 'Active' },
  { value: 'career', label: 'Career' },
];

const CATEGORY_ACCENT: Record<string, string> = {
  food: 'var(--up-cat-food-accent)',
  clubs: 'var(--up-cat-clubs-accent)',
  trips: 'var(--up-cat-trips-accent)',
  tabling: 'var(--up-cat-tabling-accent)',
  career: 'var(--up-cat-career-accent)',
  study: 'var(--up-cat-study-accent)',
  reslife: 'var(--up-cat-reslife-accent)',
  sports: 'var(--up-cat-sports-accent)',
  volunteer: 'var(--up-cat-volunteer-accent)',
  speakers: 'var(--up-cat-speakers-accent)',
  invite: 'var(--up-cat-invite-accent)',
};

function dateKey(value: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dayOrdinal(value: string) {
  return Date.parse(`${dateKey(value)}T00:00:00Z`) / 86400000;
}

function campusDay(value: string, now: string) {
  const offset = dayOrdinal(value) - dayOrdinal(now);
  const date = new Date(value);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long' }).format(date);
  if (offset === 0) return { lead: 'Today', weekday, key: dateKey(value) };
  if (offset === 1) return { lead: 'Tomorrow', weekday, key: dateKey(value) };
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', weekday: 'long', month: 'short', day: 'numeric',
  }).format(date);
  return { lead: label, weekday: '', key: dateKey(value) };
}

function detailDate(value: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', weekday: 'long', month: 'long', day: 'numeric',
  }).format(new Date(value));
}

/** "1 event", "6 events". */
function eventCount(count: number) {
  return `${count} ${count === 1 ? 'event' : 'events'}`;
}

function queryHref(when: DiscoverWhen, filter: ShowFilter, eventId?: string, q?: string) {
  const query = new URLSearchParams(when === 'upcoming' ? { show: filter } : { when, show: filter });
  if (eventId) query.set('event', eventId);
  if (q?.trim()) query.set('q', q.trim());
  return `/discover?${query.toString()}`;
}

export function DiscoverView({ events: initialEvents, now: initialNow, counts: initialCounts, total: initialTotal, nextCursor: initialNextCursor, error: initialError, when, filter, q: initialQ, initialEventId }: DiscoverViewProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [selectedId, setSelectedId] = useState(initialEventId);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [events, setEvents] = useState(initialEvents);
  const [now, setNow] = useState(initialNow);
  const [counts, setCounts] = useState(initialCounts);
  const [total, setTotal] = useState(initialTotal);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [error, setError] = useState(initialError);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchValue, setSearchValue] = useState(initialQ);
  const selectedEvent = events.find((event) => event.id === selectedId) ?? events[0];

  useEffect(() => {
    if (initialError) {
      setError(initialError);
      return;
    }
    setEvents(initialEvents);
    setNow(initialNow);
    setCounts(initialCounts);
    setTotal(initialTotal);
    setNextCursor(initialNextCursor);
    setError('');
    setSelectedId(initialEventId);
  }, [initialCounts, initialError, initialEvents, initialEventId, initialNextCursor, initialNow, initialTotal]);
  useEffect(() => setSearchValue(initialQ), [initialQ]);
  useEffect(() => {
    const normalized = searchValue.trim();
    if (normalized === initialQ) return;
    const timeout = window.setTimeout(() => {
      setMobileDetailOpen(false);
      router.replace(queryHref(when, filter, undefined, normalized), { scroll: false });
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [filter, initialQ, router, searchValue, when]);
  useEffect(() => {
    const currentEvent = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('event');
    if (initialEventId && currentEvent !== initialEventId) {
      router.replace(queryHref(when, filter, initialEventId, initialQ), { scroll: false });
    }
  }, [filter, initialEventId, initialQ, router, when]);

  const groups = useMemo(() => {
    const sorted = [...events].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
    const byDay = new Map<string, { lead: string; weekday: string; events: CampusEvent[] }>();
    for (const event of sorted) {
      const day = campusDay(event.startsAt, now);
      const group = byDay.get(day.key) ?? { lead: day.lead, weekday: day.weekday, events: [] };
      group.events.push(event);
      byDay.set(day.key, group);
    }
    return [...byDay.values()];
  }, [events, now]);

  function chooseEvent(event: CampusEvent) {
    setSelectedId(event.id);
    setMobileDetailOpen(true);
    router.push(queryHref(when, filter, event.id, searchValue), { scroll: false });
  }

  function changeFilters(nextWhen: DiscoverWhen, nextFilter: ShowFilter) {
    setMobileDetailOpen(false);
    setError('');
    startTransition(() => router.push(queryHref(nextWhen, nextFilter, undefined, searchValue), { scroll: false }));
  }

  function backToList() {
    setMobileDetailOpen(false);
    router.replace(queryHref(when, filter, selectedEvent?.id, searchValue), { scroll: false });
  }

  async function showMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError('');
    try {
      const page = await getDiscoverData({ when: when === 'upcoming' ? undefined : when, filter, q: searchValue.trim() || undefined, limit: 50 }, { cursor: nextCursor });
      setEvents((current) => [...current, ...page.events]);
      setNextCursor(page.nextCursor);
      setNow(page.now);
      setCounts(page.counts);
      setTotal(page.counts[filter] ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load events.');
    } finally {
      setLoadingMore(false);
    }
  }

  function tryAgain() {
    setError('');
    startTransition(() => router.refresh());
  }

  const summary = `${WINDOW_OPTIONS.find((item) => item.value === when)?.label ?? 'Upcoming'} · ${eventCount(total)}`;
  const directionsUrl = selectedEvent
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
      selectedEvent.lat !== null && selectedEvent.lng !== null
        ? `${selectedEvent.lat},${selectedEvent.lng}`
        : `${selectedEvent.location} Santa Clara University`,
    )}`
    : undefined;

  return (
    <div className={`${styles.page} ${mobileDetailOpen ? styles.detailOpen : ''}`}>
      <aside className={styles.filters} aria-label="Discover filters">
        <fieldset className={styles.filterGroup}>
          <legend>When</legend>
          <div className={styles.filterOptions}>
            {WINDOW_OPTIONS.map((option) => (
              <label className={styles.filterOption} key={option.value}>
                <input
                  type="radio"
                  name="when"
                  value={option.value}
                  checked={when === option.value}
                  onChange={() => changeFilters(option.value, filter)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className={styles.filterGroup}>
          <legend>Show me</legend>
          <div className={styles.filterOptions}>
            {SHOW_OPTIONS.map((option) => (
              <label className={styles.filterOption} key={option.value}>
                <input
                  type="radio"
                  name="show"
                  value={option.value}
                  checked={filter === option.value}
                  onChange={() => changeFilters(when, option.value)}
                />
                <span>{option.label}</span>
                <span className={styles.count}>{eventCount(counts[option.value] ?? 0)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </aside>

      <main className={styles.listColumn}>
        <header className={styles.listHeader}>
          <SectionHeader title="Discover" />
          <div className={styles.searchBox}>
            <input
              aria-label="Search events"
              className={styles.searchInput}
              type="search"
              placeholder="Search events"
              maxLength={100}
              value={searchValue}
              onChange={(event) => setSearchValue(event.target.value)}
            />
            {searchValue ? <button className={styles.clearSearchButton} type="button" onClick={() => setSearchValue('')}>Clear</button> : null}
          </div>
          <p className={styles.summary}>{summary}</p>
        </header>
        <div className={isPending || loadingMore ? styles.loading : ''} aria-busy={isPending || loadingMore}>
        {error ? <div className={styles.error} role="alert"><span>{error}</span><button type="button" onClick={tryAgain}>Try again</button></div> : null}
        {events.length ? (
          <div className={styles.groups}>
            {groups.map((group) => (
              <section className={styles.dayGroup} key={group.events[0]?.startsAt}>
                <div className={styles.dayHeader}>
                  <div className={styles.dayTitle}>
                    <span>{group.lead}</span>
                    {group.weekday ? <span className={styles.weekday}>{group.weekday}</span> : null}
                  </div>
                  <span className={styles.dayCount}>{eventCount(group.events.length)}</span>
                </div>
                <div className={styles.eventList}>
                  {group.events.map((event) => {
                    const organizerLine = event.organizer ?? event.source?.label ?? 'Campus event';
                    const accent = event.category ? CATEGORY_ACCENT[event.category] : undefined;
                    return (
                      <EventRow
                        key={event.id}
                        event={event}
                        selected={selectedEvent?.id === event.id}
                        organizerLine={organizerLine}
                        signupText={event.signup.state === 'NOT_REQUIRED' ? '' : event.signup.label ?? ''}
                        organizerStyle={accent ? { color: accent } : undefined}
                        onSelect={() => chooseEvent(event)}
                      />
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : !error ? (
          <div className={styles.empty}>
            <p>{searchValue.trim() ? `No events match “${searchValue.trim()}”` : 'No events in this view.'}</p>
            {searchValue.trim() ? <button type="button" onClick={() => setSearchValue('')}>Clear search</button> : null}
          </div>
        ) : null}
        {nextCursor ? <button className={styles.showMore} type="button" disabled={loadingMore || isPending} onClick={() => void showMore()}>{loadingMore ? 'Loading events…' : 'Show more events'}</button> : null}
        </div>
      </main>

      {selectedEvent ? (
        <div className={`${styles.detailColumn} ${mobileDetailOpen ? styles.detailColumnOpen : ''}`}>
          <DetailPane
            event={selectedEvent}
            live={selectedEvent.isLiveNow}
            dateLabel={detailDate(selectedEvent.startsAt)}
            timeRange={selectedEvent.timeLabel}
            sourceLabel={selectedEvent.source?.label ?? ''}
            directionsUrl={directionsUrl}
            description={selectedEvent.description ?? ''}
            goingCount={selectedEvent.goingCount}
            onSignup={selectedEvent.signup.url ? () => window.open(selectedEvent.signup.url!, '_blank', 'noopener,noreferrer') : undefined}
            onBack={mobileDetailOpen ? backToList : undefined}
            mobile={mobileDetailOpen}
          />
        </div>
      ) : null}
    </div>
  );
}
