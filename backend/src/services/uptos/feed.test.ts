/**
 * One source of truth: a published Up-To is also a CampusEvent, so Home,
 * Discover and the Map list it, and going is counted once, on the event.
 * The Up-To side runs on ContentFakeDb, the event side on EventsFakeDb,
 * wired together the way deps.ts wires the real database.
 */
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { CAMPUS_PLACES, OTHER_PLACE_ID, placeLabel, type UpTo } from "@upto/contracts";
import { createUpTo, getSharedUpTo, rsvpUpTo, type UpTosDeps } from "../../controllers/uptos.controller.js";
import { Attendance } from "../events/attendance.js";
import { CampusEvent } from "../events/campusEvent.js";
import type { EventsDb } from "../events/db.js";
import { EventsFakeDb } from "../events/fakeDb.js";
import { windowWhere } from "../events/windows.js";
import { ContentFakeDb } from "./fakeDb.js";
import { UPTO_CATEGORY, UPTO_SOURCE, createUpToFeed, guessPlace, type FeedDb, type UpToFeed } from "./feed.js";

const NOW = new Date("2026-12-01T18:00:00.000Z");
const LATER = "2026-12-02T03:00:00.000Z";
const BENSON = CAMPUS_PLACES.find((place) => place.id === "benson")!;

const content = new ContentFakeDb();
const events = new EventsFakeDb();
content.clock = () => NOW;
events.clock = () => NOW;

let feed: UpToFeed;
let deps: UpTosDeps;

beforeEach(() => {
  content.reset();
  events.reset();
  content.insert("user", { id: "u_host", username: "host", name: "Host Person" });
  content.insert("user", { id: "u_guest", username: "guest", name: "Guest Person" });
  feed = createUpToFeed(events as unknown as FeedDb & EventsDb);
  deps = { db: content as unknown as UpTosDeps["db"], now: () => NOW, feed };
});

const plan = (extra: Record<string, unknown> = {}) => ({
  title: "Boba run",
  scheduledAt: LATER,
  location: "Benson Memorial Center, Room 105",
  placeId: "benson",
  room: "Room 105",
  publish: true,
  ...extra,
});

async function post(body: Record<string, unknown>, userId = "u_host") {
  return createUpTo(deps, userId, body);
}

const feedRows = () => events.tables.campusEvent;

describe("publishing an Up-To lists it in the event feed", () => {
  test("[normal] a published Up-To becomes one approved event with the place's pin", async () => {
    const reply = await post(plan());
    assert.equal(reply.status, 201);
    const upTo = (reply.body as { ok: true; data: UpTo }).data;
    assert.equal(upTo.location, "Benson Memorial Center, Room 105");
    assert.deepEqual([upTo.lat, upTo.lng], [BENSON.lat, BENSON.lng]);

    assert.equal(feedRows().length, 1);
    const event = feedRows()[0]!;
    const source = events.tables.eventSource[0]!;
    assert.deepEqual(
      { type: source.type, url: source.url, label: source.label },
      { type: UPTO_SOURCE.type, url: UPTO_SOURCE.url, label: UPTO_SOURCE.label },
    );
    assert.equal(event.sourceId, source.id);
    assert.equal(event.externalId, upTo.id);
    assert.equal(event.reviewStatus, "APPROVED");
    assert.equal(event.title, "Boba run");
    assert.equal(event.startsAt.toISOString(), LATER);
    assert.equal(event.location, "Benson Memorial Center, Room 105");
    assert.deepEqual([event.lat, event.lng], [BENSON.lat, BENSON.lng]);
    assert.equal(event.category, UPTO_CATEGORY);
    assert.equal(event.organizer, "Host Person (@host)");
  });

  test("[normal] the pin and the label come from the list, not from the client", async () => {
    const reply = await post(plan({ location: "anything", lat: 1, lng: 2, room: "  " }));
    const upTo = (reply.body as { ok: true; data: UpTo }).data;
    assert.equal(upTo.location, placeLabel(BENSON));
    assert.deepEqual([upTo.lat, upTo.lng], [BENSON.lat, BENSON.lng]);
  });

  test("[normal] 'Somewhere else' keeps the typed place and is listed without a pin", async () => {
    const reply = await post(plan({ placeId: OTHER_PLACE_ID, room: undefined, location: "Off campus: Pizza My Heart" }));
    assert.equal(reply.status, 201);
    const event = feedRows()[0]!;
    assert.equal(event.location, "Off campus: Pizza My Heart");
    assert.equal(event.lat, null);
    assert.equal(event.lng, null);
  });

  test("[normal] a draft is not listed", async () => {
    const reply = await post(plan({ publish: false }));
    assert.equal(reply.status, 201);
    assert.equal(feedRows().length, 0);
  });

  test("[normal] the listed event is in the upcoming feed window", async () => {
    await post(plan());
    const upcoming = await events.campusEvent.findMany({ where: { AND: [{ reviewStatus: "APPROVED" }, windowWhere(undefined, NOW)] } });
    assert.equal(upcoming.length, 1);
  });

  test("[normal] an admin's Remove (reject) takes it out of the feed, and re-listing does not bring it back", async () => {
    await post(plan());
    const event = feedRows()[0]!;
    await CampusEvent.reject(events as unknown as EventsDb, event.id);
    const visible = () => events.campusEvent.findMany({ where: { AND: [{ reviewStatus: "APPROVED" }, windowWhere(undefined, NOW)] } });
    assert.equal((await visible()).length, 0);
    // A later sync (scripts/sync-uptos.ts) refreshes the row but keeps the admin's decision.
    await feed.publish(content.tables.upTo[0] as never, "Host Person (@host)");
    assert.equal(feedRows()[0]!.reviewStatus, "REJECTED");
    assert.equal((await visible()).length, 0);
  });

  test("[invalid] a place that is not on the list is 400 and nothing is created", async () => {
    const reply = await post(plan({ placeId: "the-moon" }));
    assert.equal(reply.status, 400);
    assert.deepEqual((reply.body as { ok: false; error: unknown }).error, {
      code: "invalid_request",
      message: "Pick a place from the list.",
      field: "placeId",
    });
    assert.equal(content.tables.upTo.length, 0);
    assert.equal(feedRows().length, 0);
  });

  test("[invalid] a room over 40 characters is 400", async () => {
    const reply = await post(plan({ room: "r".repeat(41) }));
    assert.equal(reply.status, 400);
    assert.equal((reply.body as { ok: false; error: { field: string } }).error.field, "room");
  });

  test("[edge] if listing fails, the Up-To is undone, so no share link exists without its event", async () => {
    deps.feed = { ...feed, publish: async () => { throw new Error("database down"); } };
    await assert.rejects(post(plan()), /database down/);
    assert.equal(content.tables.upTo.length, 0);
  });
});

describe("going is counted once, on the event", () => {
  async function published(): Promise<UpTo> {
    return ((await post(plan())).body as { ok: true; data: UpTo }).data;
  }
  const shared = async (slug: string, viewer: string | null) =>
    ((await getSharedUpTo(deps, viewer, slug)).body as { ok: true; data: UpTo }).data;

  test("[normal] RSVP on the share page marks the guest GOING on the event", async () => {
    const upTo = await published();
    const reply = await rsvpUpTo(deps, "u_guest", upTo.id, { status: "GOING" });
    const data = (reply.body as { ok: true; data: UpTo }).data;
    assert.equal(data.goingCount, 1);
    assert.deepEqual(data.myRsvp, { going: true, anonymous: false });
    assert.equal(feedRows()[0]!.goingCount, 1);
    assert.equal(events.tables.attendance[0]!.status, "GOING");
  });

  test("[normal] Join from Discover shows on the share page, and leaving clears it", async () => {
    const upTo = await published();
    const eventId = feedRows()[0]!.id;
    await Attendance.setStatus(events as unknown as EventsDb, "u_guest", eventId, "GOING");
    let page = await shared(upTo.shareSlug, "u_guest");
    assert.equal(page.goingCount, 1);
    assert.deepEqual(page.myRsvp, { going: true, anonymous: false });
    assert.equal((await shared(upTo.shareSlug, null)).myRsvp, null);

    await Attendance.setStatus(events as unknown as EventsDb, "u_guest", eventId, "NOT_GOING");
    page = await shared(upTo.shareSlug, "u_guest");
    assert.equal(page.goingCount, 0);
    assert.equal(page.myRsvp, null);
  });

  test("[edge] an anonymous RSVP keeps its anonymity and still counts once", async () => {
    const upTo = await published();
    await rsvpUpTo(deps, "u_guest", upTo.id, { status: "GOING", anonymous: true });
    const again = await rsvpUpTo(deps, "u_guest", upTo.id, { status: "GOING", anonymous: true });
    const data = (again.body as { ok: true; data: UpTo }).data;
    assert.equal(data.goingCount, 1);
    assert.deepEqual(data.myRsvp, { going: true, anonymous: true });
  });

  test("[normal] removing an Up-To's listing takes its event and attendance out of the feed", async () => {
    const upTo = await published();
    await rsvpUpTo(deps, "u_guest", upTo.id, { status: "GOING" });
    await feed.remove([upTo.id]);
    assert.equal(feedRows().length, 0);
    assert.equal(events.tables.attendance.length, 0);
  });
});

describe("guessPlace, for Up-Tos posted before the dropdown", () => {
  test("[normal] a word that names one place picks it", () => {
    assert.equal(guessPlace("Benson")?.id, "benson");
    assert.equal(guessPlace("heafey 2nd floor")?.id, "heafey-hall");
  });

  test("[edge] words shared by several places, short words and no match give nothing", () => {
    assert.equal(guessPlace("Residence Hall"), undefined);
    assert.equal(guessPlace("Rm 2"), undefined);
    assert.equal(guessPlace("Pizza My Heart"), undefined);
  });
});
