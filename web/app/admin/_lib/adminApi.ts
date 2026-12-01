/**
 * Admin routes (Abhi's `controllers/admin.*`, not written yet — until then the
 * fixture mock answers). Paths come from ROUTES in @upto/contracts.
 *
 * Two shapes the contract doesn't declare yet, assumed here:
 *   - approve / reject return the updated CampusEvent
 *   - GET /admin/reports returns Report[]  (a { reports } wrapper is also accepted)
 */
import type { ApiResponse, CampusEvent, FlyerUploadResponse, ListEventsResponse, PendingEventsResponse, Report } from "@upto/contracts";
import { apiBaseUrl } from "@/lib/dataSource";
import { DEVICE_HEADER, call, deviceId, isMockApi, resolveRoute } from "../../(app)/create/_shared/api";

export const listPendingEvents = () => call<PendingEventsResponse>("pendingEvents");

export const approveEvent = (id: string) => call<CampusEvent>("approveEvent", { params: { id } });

export const rejectEvent = (id: string) => call<CampusEvent>("rejectEvent", { params: { id } });

/** How many pages of GET /events the live list reads: 500 events is far past a quarter of SCU's feed. */
const LIVE_PAGES = 5;

/**
 * Every event students can see right now (approved and not over), for the
 * console's Remove list. Imports and Up-Tos go live without review, so this is
 * where an admin takes one down; Remove is rejectEvent, the same move as the
 * pending queue's Reject.
 */
export async function listLiveEvents(): Promise<ApiResponse<CampusEvent[]>> {
  if (isMockApi) return { ok: true, data: [] };
  const all: CampusEvent[] = [];
  let cursor: string | null = null;
  try {
    for (let page = 0; page < LIVE_PAGES; page += 1) {
      const query = new URLSearchParams({ limit: "100" });
      if (cursor) query.set("cursor", cursor);
      const res = await fetch(`${apiBaseUrl()}/events?${query.toString()}`, {
        credentials: "include",
        headers: { [DEVICE_HEADER]: deviceId() },
      });
      const json = (await res.json().catch(() => null)) as ApiResponse<ListEventsResponse> | null;
      if (!json || !("ok" in json)) {
        return { ok: false, error: { code: "server_error", message: `Unexpected response from the server (${res.status}).` } };
      }
      if (!json.ok) return json;
      all.push(...json.data.events);
      cursor = json.data.nextCursor;
      if (!cursor) break;
    }
    return { ok: true, data: all };
  } catch {
    return { ok: false, error: { code: "server_error", message: "Couldn't reach UpTo. Check your connection and try again." } };
  }
}

export async function listReports(): Promise<ApiResponse<Report[]>> {
  const res = await call<Report[] | { reports: Report[] }>("listReports");
  if (!res.ok) return res;
  return { ok: true, data: Array.isArray(res.data) ? res.data : res.data.reports };
}

/** A made-up reading for fixture mode, so the panel can be worked on with no backend or key. */
const FIXTURE_FLYER: FlyerUploadResponse = {
  draft: {
    title: "Bronco Boba Night",
    description: "Free boba for the first 50 students. Hosted by the Vietnamese Student Association.",
    startsAt: "2026-11-21T03:00:00.000Z",
    endsAt: "2026-11-21T05:00:00.000Z",
    location: "Benson Center 21",
    category: "food",
  },
  confidence: 0.86,
};

/**
 * POST /admin/flyer. The body is the image itself, not JSON, so this cannot go
 * through call(). Returns the draft for the admin to edit; nothing is saved.
 */
export async function uploadFlyer(image: Blob): Promise<ApiResponse<FlyerUploadResponse>> {
  if (isMockApi) return { ok: true, data: FIXTURE_FLYER };
  const { method, path } = resolveRoute("uploadFlyer");
  try {
    const res = await fetch(`${apiBaseUrl()}${path}`, {
      method,
      credentials: "include",
      headers: { "content-type": image.type, [DEVICE_HEADER]: deviceId() },
      body: image,
    });
    const json: unknown = await res.json().catch(() => null);
    if (json && typeof json === "object" && "ok" in json) return json as ApiResponse<FlyerUploadResponse>;
    return { ok: false, error: { code: "server_error", message: `Unexpected response from the server (${res.status}).` } };
  } catch {
    return { ok: false, error: { code: "server_error", message: "Couldn't reach UpTo. Check your connection and try again." } };
  }
}
