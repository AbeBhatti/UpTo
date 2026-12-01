import { CAMPUS_PLACES, type CampusPlace } from "@upto/contracts";
import { Attendance } from "../events/attendance.js";
import type { AttendanceRow, AttendanceStatusValue, CampusEventRow, EventSourceRow, EventsDb } from "../events/db.js";
import type { UpToRow } from "./db.js";

/**
 * One source of truth for what students see: a published Up-To is also a
 * CampusEvent, so Home, Discover and the Map list student plans next to the
 * imported SCU events with no second feed to merge.
 *
 * The event is filed under one MANUAL EventSource ("Up-Tos") with
 * externalId = the Up-To's id, the same (sourceId, externalId) key the
 * importer uses, so it can be found, updated and removed by Up-To id. It
 * lands APPROVED like every other event; an admin can still take it down.
 *
 * Going is counted once: on the event's Attendance rows. RSVPing on the share
 * page marks the student GOING on the event, and the share page reads the
 * event's count, so Discover's Join and the share page always agree.
 */

export const UPTO_SOURCE = { type: "MANUAL", url: "upto://uptos", label: "Up-Tos" } as const;
/** The design category Up-Tos file under ("invite"), so they get its chip colour. */
export const UPTO_CATEGORY = "invite";

type FeedKey = { sourceId_externalId: { sourceId: string; externalId: string } };

/** The slice of the database the feed touches. Prisma and EventsFakeDb both fit. */
export interface FeedDb {
  eventSource: {
    findFirst(args: { where: { type: "MANUAL"; url: string } }): Promise<EventSourceRow | null>;
    create(args: { data: { type: "MANUAL"; url: string; label: string } }): Promise<EventSourceRow>;
  };
  campusEvent: {
    findUnique(args: { where: FeedKey }): Promise<CampusEventRow | null>;
    upsert(args: {
      where: FeedKey;
      create: FeedColumns & { sourceId: string; externalId: string; reviewStatus: "APPROVED" };
      update: FeedColumns;
    }): Promise<CampusEventRow>;
    deleteMany(args: { where: { sourceId: string; externalId: { in: string[] } } }): Promise<{ count: number }>;
  };
  attendance: {
    findUnique(args: { where: { userId_campusEventId: { userId: string; campusEventId: string } } }): Promise<AttendanceRow | null>;
  };
}

interface FeedColumns {
  title: string;
  description: string | null;
  startsAt: Date;
  endsAt: null;
  location: string;
  lat: number | null;
  lng: number | null;
  organizer: string;
  category: string;
}

export interface FeedStatus {
  eventId: string;
  goingCount: number;
  going: boolean;
}

export interface UpToFeed {
  /** Puts a published Up-To in the feed, or refreshes it. Idempotent. */
  publish(upTo: UpToRow, organizer: string): Promise<void>;
  /** Takes these Up-Tos' events out of the feed (their attendance goes with them). */
  remove(upToIds: string[]): Promise<void>;
  /** The event's going count and whether this viewer is GOING; null if not in the feed. */
  status(upToId: string, viewerId: string | null): Promise<FeedStatus | null>;
  /** Marks the user GOING on the Up-To's event. No-op if it is not in the feed. */
  going(upToId: string, userId: string): Promise<void>;
}

/** organizer is shown as a chip on the event; 120 is CampusEvent.organizer's limit. */
export function organizerFor(name: string, username: string): string {
  return `${name} (@${username})`.slice(0, 120);
}

export function createUpToFeed(db: FeedDb & EventsDb): UpToFeed {
  let sourceId: string | null = null;
  const source = async (): Promise<string> => {
    if (sourceId) return sourceId;
    const row =
      (await db.eventSource.findFirst({ where: { type: UPTO_SOURCE.type, url: UPTO_SOURCE.url } })) ??
      (await db.eventSource.create({ data: { ...UPTO_SOURCE } }));
    sourceId = row.id;
    return row.id;
  };
  const key = async (upToId: string): Promise<FeedKey> => ({ sourceId_externalId: { sourceId: await source(), externalId: upToId } });
  const find = async (upToId: string) => db.campusEvent.findUnique({ where: await key(upToId) });

  return {
    async publish(upTo, organizer) {
      const columns: FeedColumns = {
        title: upTo.title,
        description: upTo.description,
        startsAt: upTo.scheduledAt,
        endsAt: null,
        location: upTo.location,
        lat: upTo.lat,
        lng: upTo.lng,
        organizer,
        category: UPTO_CATEGORY,
      };
      const where = await key(upTo.id);
      await db.campusEvent.upsert({
        where,
        create: { ...columns, ...where.sourceId_externalId, reviewStatus: "APPROVED" },
        update: columns,
      });
    },

    async remove(upToIds) {
      if (upToIds.length === 0) return;
      await db.campusEvent.deleteMany({ where: { sourceId: await source(), externalId: { in: upToIds } } });
    },

    async status(upToId, viewerId) {
      const event = await find(upToId);
      if (event === null) return null;
      const mine =
        viewerId === null
          ? null
          : await db.attendance.findUnique({ where: { userId_campusEventId: { userId: viewerId, campusEventId: event.id } } });
      return { eventId: event.id, goingCount: event.goingCount, going: mine?.status === "GOING" };
    },

    async going(upToId, userId) {
      const event = await find(upToId);
      if (event === null) return;
      const status: AttendanceStatusValue = "GOING";
      await Attendance.setStatus(db, userId, event.id, status);
    },
  };
}

/**
 * The one campus place free text names, or undefined if none or several do.
 * Only for Up-Tos posted before the place dropdown (scripts/sync-uptos.ts):
 * "Benson" -> Benson Memorial Center, "Hall" -> nothing (too many).
 */
export function guessPlace(text: string): CampusPlace | undefined {
  const words = text.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter((w) => w.length >= 4);
  if (words.length === 0) return undefined;
  const hits = CAMPUS_PLACES.filter((place) => {
    const name = place.name.toLowerCase();
    return words.some((word) => name.split(/[^a-z0-9']+/).includes(word));
  });
  return hits.length === 1 ? hits[0] : undefined;
}
