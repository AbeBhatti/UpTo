/**
 * Flyer reading (WO-15): the model's answer becomes a checked draft, the
 * Gemini client fails with messages an admin can act on, and the route ties
 * them together without saving anything.
 *
 *   npx tsx --test --test-reporter=spec src/services/flyer/flyer.test.ts
 */

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, describe, test } from "node:test";
import express from "express";
import { ADMIN, ME, PEOPLE } from "@upto/fixtures";
import type { AdminDb } from "../../controllers/admin.controller.js";
import { adminRouter } from "../../routes/admin.route.js";
import { eventsDb } from "../events/fakeDb.js";
import { contentDb } from "../uptos/fakeDb.js";
import { campusLocalToInstant, toFlyerDraft } from "./draft.js";
import { createGeminiFlyerReader, flyerPrompt, FlyerReadError, geminiFlyerReaderFromEnv, type FlyerReader } from "./gemini.js";

const NOW = new Date("2026-11-16T17:00:00.000Z"); // Monday 9 a.m. Pacific

describe("toFlyerDraft", () => {
  test("[normal] a complete reading becomes a draft with UTC times", () => {
    const result = toFlyerDraft({
      title: "  Bronco  Boba Night ",
      description: "Free boba for the first 50 students.",
      startsAtLocal: "2026-11-20T19:00",
      endsAtLocal: "2026-11-20T21:30",
      location: "Benson Center 21",
      category: "food",
      confidence: 0.9,
    });
    assert.ok(result.ok);
    assert.deepEqual(result.value, {
      draft: {
        title: "Bronco Boba Night",
        description: "Free boba for the first 50 students.",
        startsAt: "2026-11-21T03:00:00.000Z", // 7 p.m. PST
        endsAt: "2026-11-21T05:30:00.000Z",
        location: "Benson Center 21",
        category: "food",
      },
      confidence: 0.9,
    });
  });

  test("[normal] Pacific daylight time is honored before the November change", () => {
    assert.equal(campusLocalToInstant("2026-10-15T12:00")!.toISOString(), "2026-10-15T19:00:00.000Z");
    assert.equal(campusLocalToInstant("2026-11-15T12:00")!.toISOString(), "2026-11-15T20:00:00.000Z");
  });

  test("[edge] an unknown category becomes null and a missing location lowers confidence", () => {
    const result = toFlyerDraft({ title: "Mixer", startsAtLocal: "2026-11-20T18:00", category: "party", confidence: 0.8 });
    assert.ok(result.ok);
    assert.equal(result.value.draft.category, null);
    assert.equal(result.value.draft.location, "");
    assert.equal(result.value.draft.endsAt, null);
    assert.equal(result.value.confidence, 0.55);
  });

  test("[edge] an end before the start is dropped, and fields are cut to the column limits", () => {
    const result = toFlyerDraft({
      title: "x".repeat(300),
      startsAtLocal: "2026-11-20T18:00",
      endsAtLocal: "2026-11-20T17:00",
      location: "y".repeat(300),
      description: "z".repeat(3000),
    });
    assert.ok(result.ok);
    assert.equal(result.value.draft.title.length, 200);
    assert.equal(result.value.draft.location.length, 200);
    assert.equal(result.value.draft.description!.length, 2000);
    assert.equal(result.value.draft.endsAt, null);
  });

  test("[invalid] no title, or no readable start time, is not a draft", () => {
    assert.match((toFlyerDraft({ startsAtLocal: "2026-11-20T18:00" }) as { message: string }).message, /title/);
    for (const startsAtLocal of [null, "Thursday at 7", "2026-02-30T18:00", "2026-11-20T25:00"]) {
      const result = toFlyerDraft({ title: "Mixer", startsAtLocal });
      assert.equal(result.ok, false, String(startsAtLocal));
    }
  });
});

/** A fetch that answers like the Gemini REST API and records what it was sent. */
function fakeGemini(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const doFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { calls, doFetch };
}

const answer = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });

describe("Gemini flyer reader", () => {
  test("[normal] sends the image inline with the key in a header, and parses the JSON answer", async () => {
    const { calls, doFetch } = fakeGemini(200, answer('```json\n{"title":"Mixer","startsAtLocal":"2026-11-20T18:00"}\n```'));
    const read = createGeminiFlyerReader({ apiKey: "test-key-123", model: "gemini-test", fetch: doFetch, now: () => NOW });
    const result = await read(Buffer.from("png-bytes"), "image/png");
    assert.deepEqual(result, { title: "Mixer", startsAtLocal: "2026-11-20T18:00" });
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /\/models\/gemini-test:generateContent$/);
    assert.ok(!calls[0]!.url.includes("test-key-123"), "the key is never in the URL");
    assert.equal((calls[0]!.init.headers as Record<string, string>)["x-goog-api-key"], "test-key-123");
    const sent = JSON.parse(String(calls[0]!.init.body));
    assert.deepEqual(sent.contents[0].parts[0].inline_data, { mime_type: "image/png", data: Buffer.from("png-bytes").toString("base64") });
  });

  test("[normal] the prompt gives today's campus date so a flyer without a year resolves forward", () => {
    assert.match(flyerPrompt(NOW), /Today is Mon 2026-11-16/);
    assert.match(flyerPrompt(NOW), /America\/Los_Angeles/);
  });

  test("[invalid] quota, bad key and unreadable answers become messages an admin can act on", async () => {
    const cases: [number, unknown, RegExp][] = [
      [429, { error: { status: "RESOURCE_EXHAUSTED" } }, /quota/],
      [403, { error: { status: "PERMISSION_DENIED" } }, /GEMINI_API_KEY/],
      [500, {}, /Try again/],
      [200, answer("not json"), /wasn't readable/],
      [200, { promptFeedback: { blockReason: "SAFETY" } }, /wouldn't read/],
    ];
    for (const [status, body, message] of cases) {
      const read = createGeminiFlyerReader({ apiKey: "k", fetch: fakeGemini(status, body).doFetch });
      await assert.rejects(read(Buffer.from("x"), "image/png"), (error: unknown) => error instanceof FlyerReadError && message.test(error.message));
    }
  });

  test("[edge] no GEMINI_API_KEY means no reader", () => {
    assert.equal(geminiFlyerReaderFromEnv({}), null);
    assert.equal(geminiFlyerReaderFromEnv({ GEMINI_API_KEY: "  " }), null);
    assert.equal(typeof geminiFlyerReaderFromEnv({ GEMINI_API_KEY: "k" }), "function");
  });
});

describe("POST /admin/flyer", () => {
  let server: Server;
  let baseUrl: string;
  let reads: { bytes: number; mimeType: string }[] = [];
  let reply: Awaited<ReturnType<FlyerReader>> | Error = {};

  const readFlyer: FlyerReader = async (image, mimeType) => {
    reads.push({ bytes: image.length, mimeType });
    if (reply instanceof Error) throw reply;
    return reply;
  };
  // Admin checks read users from the content fake; "nothing saved" reads events from the events fake.
  const db = {
    get campusEvent() { return eventsDb.campusEvent; },
    get user() { return contentDb.user; },
  } as unknown as AdminDb;

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(adminRouter({ db, now: () => NOW, currentUserId: (request) => request.header("x-user-id") ?? null, readFlyer }));
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    reads = [];
    eventsDb.reset();
    contentDb.reset();
    for (const person of PEOPLE) contentDb.insert("user", { ...person, isAdmin: person.id === ADMIN.id });
  });

  const upload = async (body: Uint8Array<ArrayBuffer> | string, contentType: string, as: string | null = ADMIN.id) => {
    const headers: Record<string, string> = { "content-type": contentType };
    if (as) headers["x-user-id"] = as;
    const response = await fetch(`${baseUrl}/admin/flyer`, { method: "POST", headers, body });
    return { status: response.status, body: await response.json() };
  };

  test("[normal] an admin's flyer comes back as a draft, and nothing is saved", async () => {
    reply = { title: "Bronco Boba Night", startsAtLocal: "2026-11-20T19:00", location: "Benson 21", category: "food", confidence: 0.9 };
    const result = await upload(new Uint8Array(2048), "image/jpeg");
    assert.equal(result.status, 200);
    assert.equal(result.body.data.draft.title, "Bronco Boba Night");
    assert.equal(result.body.data.draft.startsAt, "2026-11-21T03:00:00.000Z");
    assert.deepEqual(reads, [{ bytes: 2048, mimeType: "image/jpeg" }]);
    assert.equal(eventsDb.tables.campusEvent.length, 0, "never auto-published");
  });

  test("[invalid] students cannot use it, and the model is never called for them", async () => {
    assert.equal((await upload(new Uint8Array(10), "image/png", ME.id)).status, 403);
    assert.equal((await upload(new Uint8Array(10), "image/png", null)).status, 401);
    assert.equal(reads.length, 0);
  });

  test("[invalid] wrong type, empty and oversized uploads are 400 and 413 with field image", async () => {
    const wrong = await upload("{}", "application/json");
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.field, "image");
    assert.equal((await upload(new Uint8Array(10), "image/gif")).status, 400);
    assert.equal((await upload(new Uint8Array(0), "image/png")).status, 400);
    const huge = await upload(new Uint8Array(5 * 1024 * 1024 + 1), "image/png");
    assert.equal(huge.status, 413);
    assert.equal(huge.body.error.code, "invalid_request");
    assert.equal(reads.length, 0);
  });

  test("[invalid] a flyer with no date is a 422 the admin can read, and a quota error is a 503", async () => {
    reply = { title: "Mixer", startsAtLocal: null };
    const noDate = await upload(new Uint8Array(10), "image/png");
    assert.equal(noDate.status, 422);
    assert.match(noDate.body.error.message, /date and start time/);

    reply = new FlyerReadError("Gemini's free quota is used up for now.", 503);
    const quota = await upload(new Uint8Array(10), "image/png");
    assert.equal(quota.status, 503);
    assert.equal(quota.body.error.code, "server_error");
    assert.match(quota.body.error.message, /quota/);
  });
});
