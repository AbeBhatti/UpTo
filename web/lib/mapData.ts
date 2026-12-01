import type { ApiResponse, CampusEvent, Drop, ListEventsResponse } from '@upto/contracts';
import { DROPS, EVENTS, UPTO_EVENTS } from '@upto/fixtures';
import { apiBaseUrl, USE_FIXTURES } from './dataSource';

export type MapItem =
  | { kind: 'event'; id: string; event: CampusEvent; lat: number; lng: number }
  | { kind: 'drop'; id: string; drop: Drop; lat: number; lng: number };

const EVENT_PAGE_CAP = 20;

async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { method: 'GET', credentials: 'include' });
  const result = (await response.json()) as ApiResponse<T>;
  if (!response.ok) throw new Error(`Could not load map data (HTTP ${response.status}).`);
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

async function loadEvents(): Promise<CampusEvent[]> {
  const events: CampusEvent[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (let page = 0; page < EVENT_PAGE_CAP; page += 1) {
    // No `when`: every event that hasn't ended. The named windows don't overlap
    // ('quarter' starts a week out), so any one of them would hide the rest.
    const params = new URLSearchParams({ limit: '100' });
    if (cursor) params.set('cursor', cursor);
    const data: ListEventsResponse = await readJson(`${apiBaseUrl()}/events?${params.toString()}`);
    events.push(...data.events);
    cursor = data.nextCursor;
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
  }
  return events;
}

export async function getMapItems(): Promise<MapItem[]> {
  let events: CampusEvent[];
  let drops: Drop[];
  if (USE_FIXTURES) {
    events = [...EVENTS, ...UPTO_EVENTS].filter((event) => event.reviewStatus === 'APPROVED');
    drops = DROPS.filter((drop) => drop.isActive);
  } else {
    [events, drops] = await Promise.all([
      loadEvents(),
      readJson<Drop[]>(`${apiBaseUrl()}/drops`),
    ]);
  }

  return [
    ...events
      .filter((event) => event.lat !== null && event.lng !== null)
      .map((event) => ({ kind: 'event' as const, id: event.id, event, lat: event.lat as number, lng: event.lng as number })),
    ...drops
      .filter((drop) => drop.isActive)
      .map((drop) => ({ kind: 'drop' as const, id: drop.id, drop, lat: drop.lat, lng: drop.lng })),
  ];
}
