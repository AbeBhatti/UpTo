import { OTHER_PLACE_ID, campusPlace, placeLabel, type ApiResponse, type ErrorCode, type Poll, type UpTo, type UpToReport } from "@upto/contracts";
import type { UpToRow, UpTosDb } from "../services/uptos/db.js";
import { loadPoll, toPublicUser, toUpTo } from "../services/uptos/present.js";
import { reportBase, reportDetails, type ReportsDb } from "../services/uptos/reports.js";
import { organizerFor, type UpToFeed } from "../services/uptos/feed.js";
import { DEFAULT_SHARE_BASE_URL, newShareSlug } from "../services/uptos/slug.js";
import { isUniqueClash } from "../services/verification/db.js";
import { createPollSchema, respondPollSchema } from "../validators/poll.validator.js";
import { createUpToSchema, submitReportSchema, upToRsvpSchema } from "../validators/upto.validator.js";

/**
 * Up-Tos: plans students post themselves (Lab 4: UpTo). Every function takes
 * the viewer's id (null when signed out, for the reads) and returns
 * { status, body }; the route file adapts it to Express.
 *
 * Who sees what: a published Up-To is visible to anyone, signed in or not,
 * because its share link is meant to be passed around. An unpublished one is
 * visible only to its creator; to anyone else it is 404, not 403, so its
 * existence does not leak.
 */

export interface UpTosDeps {
  db: UpTosDb & ReportsDb;
  now: () => Date;
  /** Base of UpTo.shareUrl. Defaults to https://up-to.co, as in the fixtures. */
  shareBaseUrl?: string;
  /** Overridable so tests can force a slug clash. */
  newSlug?: () => string;
  /**
   * The event feed (services/uptos/feed.ts): a published Up-To is also listed
   * on Home, Discover and the Map, and its going count lives there. Optional
   * so the Up-To tests that predate it run without an events table.
   */
  feed?: UpToFeed;
}

export interface Reply<T> {
  status: number;
  body: ApiResponse<T>;
}

function fail<T>(status: number, code: ErrorCode, message: string, field?: string): Reply<T> {
  return { status, body: { ok: false, error: field ? { code, message, field } : { code, message } } };
}

function invalid<T>(error: { issues: ReadonlyArray<{ message: string; path: ReadonlyArray<PropertyKey> }> }): Reply<T> {
  const issue = error.issues[0];
  const field = issue?.path[0];
  return fail(400, "invalid_request", issue?.message ?? "Invalid request", typeof field === "string" ? field : undefined);
}

const ok = <T>(data: T, status = 200): Reply<T> => ({ status, body: { ok: true, data } });

const noUpTo = <T>() => fail<T>(404, "not_found", "Up-To not found");

/** A slug clash is retried this many times before giving up with a 500. */
const SLUG_ATTEMPTS = 5;

export function canSee(row: UpToRow, viewerId: string | null): boolean {
  return row.published || row.creatorId === viewerId;
}

const shareBase = (deps: UpTosDeps) => deps.shareBaseUrl ?? DEFAULT_SHARE_BASE_URL;

/**
 * toUpTo, with going read from the feed when the Up-To is in it: the event's
 * Attendance rows are the one count, so Discover's Join and the share page's
 * RSVP agree. Anonymity is still the Up-To RSVP's.
 */
async function present(deps: UpTosDeps, row: UpToRow, viewerId: string | null): Promise<UpTo> {
  const upTo = await toUpTo(deps.db, row, viewerId, deps.now(), shareBase(deps));
  const status = row.published && deps.feed ? await deps.feed.status(row.id, viewerId) : null;
  if (status === null) return upTo;
  return {
    ...upTo,
    goingCount: status.goingCount,
    myRsvp: status.going ? { going: true, anonymous: upTo.myRsvp?.anonymous ?? false } : null,
  };
}

type Where = { location: string; lat: number | null; lng: number | null };

/** Where an Up-To is, from a listed place (server-side pin) or free text. */
function whereFrom(input: { location: string; placeId?: string; room?: string; lat?: number; lng?: number }): Where | null {
  if (input.placeId === undefined || input.placeId === OTHER_PLACE_ID) {
    return { location: input.location, lat: input.lat ?? null, lng: input.lng ?? null };
  }
  const place = campusPlace(input.placeId);
  if (place === undefined) return null;
  return { location: placeLabel(place, input.room), lat: place.lat, lng: place.lng };
}

/** The Up-To this viewer may see, or null for unknown and hidden alike. */
export async function visibleUpTo(db: UpTosDb, upToId: string, viewerId: string | null): Promise<UpToRow | null> {
  const row = await db.upTo.findUnique({ where: { id: upToId } });
  return row !== null && canSee(row, viewerId) ? row : null;
}

// POST /uptos — UpTo.publish() is `publish: true`; there is no separate publish route.
export async function createUpTo(deps: UpTosDeps, userId: string, body: unknown): Promise<Reply<UpTo>> {
  const parsed = createUpToSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);
  const input = parsed.data;
  const now = deps.now();
  // Here, not in createUpToSchema: the schema has no clock, and the form
  // checks the same thing, so this only stops clients that skip the form.
  if (new Date(input.scheduledAt).getTime() < now.getTime()) {
    return fail(400, "invalid_request", "Pick a time that hasn't passed.", "scheduledAt");
  }
  const published = input.publish === true;
  const where = whereFrom(input);
  if (where === null) return fail(400, "invalid_request", "Pick a place from the list.", "placeId");

  for (let attempt = 1; attempt <= SLUG_ATTEMPTS; attempt++) {
    try {
      const row = await deps.db.upTo.create({
        data: {
          creatorId: userId,
          title: input.title,
          description: input.description,
          scheduledAt: new Date(input.scheduledAt),
          location: where.location,
          lat: where.lat,
          lng: where.lng,
          contact: input.contact ?? null,
          shareSlug: (deps.newSlug ?? newShareSlug)(),
          published,
          publishedAt: published ? now : null,
        },
      });
      if (published && deps.feed) {
        const creator = await deps.db.user.findUnique({ where: { id: userId } });
        try {
          await deps.feed.publish(row, organizerFor(creator?.name ?? "A student", creator?.username ?? "student"));
        } catch (error) {
          // Never a share link that is missing from the feed: undo, and let it 500.
          await deps.db.upTo.delete({ where: { id: row.id } });
          throw error;
        }
      }
      return ok(await present(deps, row, userId), 201);
    } catch (error) {
      if (!isUniqueClash(error)) throw error;
    }
  }
  return fail(500, "server_error", "Could not create a share link. Try again.");
}

// GET /uptos/:id
export async function getUpTo(deps: UpTosDeps, viewerId: string | null, upToId: string): Promise<Reply<UpTo>> {
  const row = await visibleUpTo(deps.db, upToId, viewerId);
  if (row === null) return noUpTo();
  return ok(await present(deps, row, viewerId));
}

// GET /u/:slug — the public share page. No session needed; published only,
// even for the creator, so the page shows exactly what a visitor would see.
export async function getSharedUpTo(deps: UpTosDeps, viewerId: string | null, slug: string): Promise<Reply<UpTo>> {
  const row = await deps.db.upTo.findUnique({ where: { shareSlug: slug } });
  if (row === null || !row.published) return noUpTo();
  return ok(await present(deps, row, viewerId));
}

// POST /uptos/:id/rsvp — GOING, optionally anonymous. Repeating it updates the
// anonymity rather than adding a second RSVP.
export async function rsvpUpTo(deps: UpTosDeps, userId: string, upToId: string, body: unknown): Promise<Reply<UpTo>> {
  const parsed = upToRsvpSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);

  const row = await visibleUpTo(deps.db, upToId, userId);
  if (row === null) return noUpTo();

  const anonymous = parsed.data.anonymous ?? false;
  await deps.db.upToRsvp.upsert({
    where: { upToId_userId: { upToId, userId } },
    create: { upToId, userId, anonymous },
    update: { anonymous },
  });
  await deps.feed?.going(upToId, userId);
  return ok(await present(deps, row, userId));
}

// POST /uptos/:id/poll — the creator adds the one poll an Up-To may have.
// Slots keep the order given; a slot with no `order` takes its list position.
export async function createPoll(deps: UpTosDeps, userId: string, upToId: string, body: unknown): Promise<Reply<Poll>> {
  const parsed = createPollSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);

  const row = await visibleUpTo(deps.db, upToId, userId);
  if (row === null) return noUpTo();
  if (row.creatorId !== userId) return fail(403, "forbidden", "Only the person who posted this Up-To can add a poll.");

  const already = () => fail<Poll>(400, "invalid_request", "This Up-To already has a poll.");
  if ((await deps.db.poll.findUnique({ where: { upToId } })) !== null) return already();

  try {
    await deps.db.$transaction(async (tx) => {
      const poll = await tx.poll.create({ data: { upToId, question: parsed.data.question } });
      for (const [index, slot] of parsed.data.slots.entries()) {
        await tx.pollSlot.create({ data: { pollId: poll.id, label: slot.label, order: slot.order ?? index } });
      }
    });
  } catch (error) {
    // Two creates racing: Poll.upToId is unique, so the loser lands here.
    if (isUniqueClash(error)) return already();
    throw error;
  }
  return ok((await loadPoll(deps.db, upToId, userId))!, 201);
}

// POST /uptos/:id/poll/respond — the caller's availability per slot. Each
// answer replaces the caller's previous one for that slot.
export async function respondPoll(deps: UpTosDeps, userId: string, upToId: string, body: unknown): Promise<Reply<Poll>> {
  const parsed = respondPollSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);

  const row = await visibleUpTo(deps.db, upToId, userId);
  if (row === null) return noUpTo();
  const poll = await deps.db.poll.findUnique({ where: { upToId } });
  if (poll === null) return fail(404, "not_found", "This Up-To has no poll.");

  const slotIds = new Set((await deps.db.pollSlot.findMany({ where: { pollId: poll.id } })).map((slot) => slot.id));
  const stranger = parsed.data.responses.find((response) => !slotIds.has(response.slotId));
  if (stranger) return fail(400, "invalid_request", `slot ${stranger.slotId} is not in this poll`, "responses");

  await deps.db.$transaction(async (tx) => {
    for (const { slotId, available } of parsed.data.responses) {
      await tx.pollResponse.upsert({
        where: { slotId_userId: { slotId, userId } },
        create: { slotId, userId, available },
        update: { available },
      });
    }
  });
  return ok((await loadPoll(deps.db, upToId, userId))!);
}

// POST /uptos/:id/report — narrowed into the class diagram's UpToReport.
export async function reportUpTo(deps: UpTosDeps, userId: string, upToId: string, body: unknown): Promise<Reply<UpToReport>> {
  const parsed = submitReportSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);

  // Only what the reporter can see can be reported; a hidden draft stays 404.
  const row = await visibleUpTo(deps.db, upToId, userId);
  if (row === null) return noUpTo();
  const reporter = await deps.db.user.findUnique({ where: { id: userId } });
  if (reporter === null) return fail(401, "unauthorized", "Sign in first.");

  const report = await deps.db.report.create({
    data: {
      reporterId: userId,
      targetType: "UPTO",
      reason: parsed.data.reason,
      details: reportDetails(parsed.data.details),
      upToId,
      dropId: null,
      messageId: null,
    },
  });
  const upTo = await toUpTo(deps.db, row, userId, deps.now(), shareBase(deps));
  return ok({ ...reportBase(report, toPublicUser(reporter)), targetType: "UPTO", upTo }, 201);
}
