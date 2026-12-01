/** Search behavior for GET /events, exercised through the real router and an in-memory Prisma-shaped fake. */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, describe, test } from "node:test";
import express from "express";
import type { CampusEvent } from "@upto/contracts";
import { NOW } from "@upto/fixtures";
import type { EventsDb, EventWithDetails } from "../services/events/db.js";
import { eventsRouter } from "./events.route.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Where = Record<string, any>;
const comparable = (value: any) => value instanceof Date ? value.getTime() : value;

function matches(row: Record<string, any>, where?: Where): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, condition]) => {
    if (condition === undefined) return true;
    if (key === "AND") return (Array.isArray(condition) ? condition : [condition]).every((part) => matches(row, part));
    if (key === "OR") return condition.some((part: Where) => matches(row, part));
    if (key === "NOT") return !(Array.isArray(condition) ? condition : [condition]).some((part) => matches(row, part));
    const actual = comparable(row[key]);
    if (condition && typeof condition === "object" && !(condition instanceof Date)) {
      return Object.entries(condition).every(([operator, expected]) => {
        const value = comparable(expected);
        if (operator === "mode") return true;
        if (operator === "contains") {
          const haystack = String(actual ?? "");
          return condition.mode === "insensitive"
            ? haystack.toLocaleLowerCase().includes(String(expected).toLocaleLowerCase())
            : haystack.includes(String(expected));
        }
        if (operator === "equals") return actual === comparable(expected);
        if (operator === "lt") return actual !== null && actual < value;
        if (operator === "lte") return actual !== null && actual <= value;
        if (operator === "gt") return actual !== null && actual > value;
        if (operator === "gte") return actual !== null && actual >= value;
        return false;
      });
    }
    return actual === comparable(condition);
  });
}

class SearchFakeDb {
  rows: Array<Record<string, any>> = [];
  campusEvent = {
    findMany: async (args: { where: Where; include: unknown; orderBy: Where[]; skip?: number; take?: number }) => {
      let rows = this.rows.filter((row) => matches(row, args.where));
      rows = [...rows].sort((left, right) => {
        for (const order of args.orderBy) {
          const [field, direction] = Object.entries(order)[0] as [string, "asc" | "desc"];
          const a = comparable(left[field]); const b = comparable(right[field]);
          if (a === b) continue;
          const result = a < b ? -1 : 1;
          return direction === "desc" ? -result : result;
        }
        return 0;
      });
      const start = args.skip ?? 0;
      return rows.slice(start, args.take === undefined ? undefined : start + args.take).map((row) => ({ ...row, source: null, attendances: [] })) as unknown as EventWithDetails[];
    },
    count: async ({ where }: { where: Where }) => this.rows.filter((row) => matches(row, where)).length,
    findUnique: async () => null,
    update: async () => { throw new Error("not implemented"); },
  };
  attendance = { count: async () => 0, upsert: async () => { throw new Error("not implemented"); } };
  user = { findUnique: async () => null };
  $transaction = async <T>(fn: (tx: EventsDb) => Promise<T>) => fn(this as unknown as EventsDb);

  reset() { this.rows = []; }
  insert(data: Partial<CampusEvent> & { id: string; title: string; startsAt: string; location: string; reviewStatus?: "APPROVED" | "PENDING" | "REJECTED" }) {
    this.rows.push({
      id: data.id, title: data.title, description: data.description ?? null, startsAt: new Date(data.startsAt),
      endsAt: data.endsAt ? new Date(data.endsAt) : null, location: data.location, lat: null, lng: null,
      organizer: data.organizer ?? null, category: data.category ?? null, goingCount: 0,
      reviewStatus: data.reviewStatus ?? "APPROVED", signupUrl: data.signup?.url ?? null,
      signupOpensAt: null, signupClosesAt: null, sourceId: null, source: null, attendances: [],
    });
  }
}

const db = new SearchFakeDb();
const now = () => new Date(NOW);
const app = express();
app.use(eventsRouter({ db: db as unknown as EventsDb, now, currentUserId: () => null }));
let server: Server;
let baseUrl: string;

before(async () => {
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});
after(async () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
beforeEach(() => {
  db.reset();
  db.insert({ id: "title-match", title: "Fall Diversity Forum", startsAt: "2026-11-16T20:00:00.000Z", location: "Benson", organizer: "SCU", category: "career" });
  db.insert({ id: "location-match", title: "Community Night", startsAt: "2026-11-17T20:00:00.000Z", location: "Diversity Center", organizer: "SCU", category: "clubs" });
  db.insert({ id: "organizer-match", title: "Campus Mixer", startsAt: "2026-11-18T20:00:00.000Z", location: "Locatelli", organizer: "Office of Diversity", category: "food" });
  db.insert({ id: "outside-week", title: "Winter Conference", startsAt: "2027-01-15T20:00:00.000Z", location: "Benson", organizer: "SCU", category: "career" });
});

interface Reply { status: number; body: any }
async function get(path: string): Promise<Reply> {
  const response = await fetch(`${baseUrl}${path}`);
  return { status: response.status, body: await response.json() };
}
const ids = (reply: Reply) => reply.body.data.events.map((event: CampusEvent) => event.id);

describe("GET /events search", () => {
  test("matches title, location, and organizer", async () => {
    assert.deepEqual(ids(await get("/events?q=Forum")), ["title-match"]);
    assert.deepEqual(ids(await get("/events?q=Diversity%20Center")), ["location-match"]);
    assert.deepEqual(ids(await get("/events?q=Office%20of%20Diversity")), ["organizer-match"]);
  });

  test("matches case-insensitively and trims q", async () => {
    assert.deepEqual(ids(await get("/events?q=%20fAlL%20dIvErSiTy%20")), ["title-match"]);
  });

  test("counts reflect q and combine with the time and selected filter scopes", async () => {
    const reply = await get("/events?when=week&filter=career&q=Diversity");
    assert.equal(reply.status, 200);
    assert.deepEqual(ids(reply), ["title-match"]);
    assert.deepEqual(reply.body.data.counts, { all: 3, free_food: 1, clubs: 1, active: 0, career: 1 });
  });

  test("empty q is the same as no search", async () => {
    const noSearch = await get("/events");
    const empty = await get("/events?q=%20%20");
    assert.deepEqual(ids(empty), ids(noSearch));
    assert.deepEqual(empty.body.data.counts, noSearch.body.data.counts);
  });

  test("rejects overlong q and unknown parameters", async () => {
    const long = await get(`/events?q=${"x".repeat(101)}`);
    assert.equal(long.status, 400);
    assert.equal(long.body.error.code, "invalid_request");
    assert.equal(long.body.error.field, "q");
    const unknown = await get("/events?unknown=yes");
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error.code, "invalid_request");
    assert.equal(unknown.body.error.message, "unexpected query parameter: unknown");
  });
});
