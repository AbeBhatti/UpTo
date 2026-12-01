import type { CategoryKey, FlyerUploadResponse } from "@upto/contracts";
import { campusMidnight } from "../events/computed.js";
import { cleanDescription } from "../../validators/upto.validator.js";

/**
 * Turns what the model read off a flyer into a FlyerUploadResponse draft
 * (WO-15). Pure: JSON in, draft out, so the tests need no network.
 *
 * The model is never trusted. Every field is checked and trimmed to the
 * CampusEvent column limits, an unknown category becomes null, and times are
 * converted here: the model reports the clock time printed on the flyer
 * ("2026-11-20T19:00", campus time), and the server turns that into UTC, as
 * it does for every other time it shows. A flyer with no readable title or
 * start time is not a draft; the admin gets a clear message instead.
 *
 * Nothing here is saved. The admin edits the draft before anything happens.
 */

export const CATEGORY_KEYS: readonly CategoryKey[] = [
  "food", "clubs", "trips", "tabling", "career", "study", "reslife", "sports", "volunteer", "speakers", "invite",
];

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/;

/** What the model is asked to return. Every field may be missing or wrong. */
export interface ModelFlyer {
  title?: unknown;
  description?: unknown;
  startsAtLocal?: unknown;
  endsAtLocal?: unknown;
  location?: unknown;
  category?: unknown;
  confidence?: unknown;
}

export type DraftResult = { ok: true; value: FlyerUploadResponse } | { ok: false; message: string };

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

/** "2026-11-20T19:00" read as campus (Pacific) time, as a UTC instant. */
export function campusLocalToInstant(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = LOCAL_TIME.exec(value.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const utcDate = Date.UTC(year, month - 1, day);
  if (new Date(utcDate).getUTCDate() !== day) return null; // Feb 30 and friends
  // Clock time after Pacific midnight. Off by an hour only for times inside
  // the 2 a.m. DST switch itself, which no flyer prints.
  return new Date(campusMidnight(Math.round(utcDate / DAY)).getTime() + (hour * 60 + minute) * MINUTE);
}

export function toFlyerDraft(model: ModelFlyer): DraftResult {
  const title = text(model.title, 200);
  if (!title) return { ok: false, message: "Couldn't find an event title on that flyer. Enter this one by hand." };

  const startsAt = campusLocalToInstant(model.startsAtLocal);
  if (!startsAt) return { ok: false, message: "Couldn't find a date and start time on that flyer. Enter this one by hand." };

  let endsAt = campusLocalToInstant(model.endsAtLocal);
  if (endsAt && endsAt.getTime() <= startsAt.getTime()) endsAt = null;

  const rawDescription = typeof model.description === "string" ? cleanDescription(model.description).slice(0, 2000) : "";
  const category = typeof model.category === "string" && (CATEGORY_KEYS as readonly string[]).includes(model.category)
    ? (model.category as CategoryKey)
    : null;
  const reported = typeof model.confidence === "number" && Number.isFinite(model.confidence) ? model.confidence : 0.5;
  const location = text(model.location, 200);
  // A missing location or end time is something the admin must fill in, so it lowers confidence.
  const penalty = (location ? 0 : 0.2) + (endsAt ? 0 : 0.05);
  const confidence = Math.round(Math.min(1, Math.max(0, reported - penalty)) * 100) / 100;

  return {
    ok: true,
    value: {
      draft: {
        title,
        description: rawDescription || null,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt ? endsAt.toISOString() : null,
        location: location ?? "",
        category,
      },
      confidence,
    },
  };
}
