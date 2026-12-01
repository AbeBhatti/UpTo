/**
 * PATCH /auth/me (WO-21, profile editing) and POST /auth/delete (WO-16,
 * account deletion) over HTTP, against the real auth router and an in-memory
 * database small enough to read at a glance.
 *
 *   npx tsx --test --test-reporter=spec src/routes/auth.profile.route.test.ts
 */

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, describe, test } from "node:test";
import express from "express";
import type { AuthDb } from "../controllers/auth.controller.js";
import { signSession } from "../controllers/auth.controller.js";
import type { UserRow } from "../services/verification/db.js";
import { hashSecret } from "../services/verification/hashing.js";
import { AVATAR_SEED_MAX, NAME_MAX } from "../validators/profile.validator.js";
import { SESSION_COOKIE, authRouter } from "./auth.route.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// A fake with just the tables these two endpoints touch. Deleting a user
// cascades to their attendance rows, as the real foreign key does, and leaves
// goingCount alone, as the real database does.
// ---------------------------------------------------------------------------

type Attendance = { userId: string; campusEventId: string; status: "GOING" | "INTERESTED" | "NOT_GOING" };

const tables = {
  users: [] as UserRow[],
  attendances: [] as Attendance[],
  events: [] as Array<{ id: string; goingCount: number }>,
};

function matches(row: Record<string, any>, where: Record<string, any>) {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

const db: AuthDb = {
  user: {
    async findUnique({ where }) {
      return tables.users.find((u) => u.id === where.id) ?? null;
    },
    async findFirst() {
      return null;
    },
    async create() {
      throw new Error("not used");
    },
    async update({ where, data }) {
      const user = tables.users.find((u) => u.id === where.id);
      if (!user) throw new Error("P2025");
      Object.assign(user, data, { updatedAt: new Date() });
      return { ...user };
    },
    async delete({ where }) {
      const user = tables.users.find((u) => u.id === where.id);
      if (!user) throw new Error("P2025");
      tables.users = tables.users.filter((u) => u.id !== where.id);
      tables.attendances = tables.attendances.filter((a) => a.userId !== where.id);
      return user;
    },
  },
  attendance: {
    async findMany({ where }) {
      return tables.attendances.filter((a) => matches(a, where)).map((a) => ({ campusEventId: a.campusEventId }));
    },
    async count({ where }) {
      return tables.attendances.filter((a) => matches(a, where)).length;
    },
  },
  campusEvent: {
    async update({ where, data }) {
      const event = tables.events.find((e) => e.id === where.id);
      if (!event) throw new Error("P2025");
      event.goingCount = data.goingCount;
      return event;
    },
  },
  async $transaction(fn) {
    return fn(db);
  },
};

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const NOW = new Date("2026-11-30T20:00:00.000Z");
const now = () => NOW;
const PASSWORD = "correct-horse";

const app = express();
app.use(express.json());
// Password reset is not under test here; it only needs a mailer and an origin.
app.use(authRouter({ db, now, sendEmail: async () => undefined, webOrigin: "http://localhost:3000" }));

let server: Server;
let baseUrl: string;

before(async () => {
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

function user(id: string, overrides: Partial<UserRow> = {}): UserRow {
  return {
    id,
    username: id,
    name: `Name ${id}`,
    email: `${id}@example.com`,
    phone: null,
    passwordHash: null,
    googleId: null,
    avatarSeed: null,
    avatarUrl: null,
    isVerifiedStudent: false,
    campusEmail: null,
    campusVerifiedAt: null,
    classOf: null,
    isAdmin: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

beforeEach(async () => {
  const passwordHash = await hashSecret(PASSWORD);
  tables.users = [user("liz", { passwordHash, name: "Liz", avatarSeed: "sunrise" }), user("abe", { passwordHash })];
  tables.events = [
    { id: "evt_a", goingCount: 2 },
    { id: "evt_b", goingCount: 1 },
  ];
  tables.attendances = [
    { userId: "liz", campusEventId: "evt_a", status: "GOING" },
    { userId: "abe", campusEventId: "evt_a", status: "GOING" },
    { userId: "liz", campusEventId: "evt_b", status: "GOING" },
  ];
});

const sessionFor = (id: string) => `${SESSION_COOKIE}=${encodeURIComponent(signSession(id, NOW))}`;

async function request(method: string, path: string, body?: unknown, as: string | null = "liz") {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(as ? { cookie: sessionFor(as) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any, setCookie: response.headers.get("set-cookie") };
}

// ---------------------------------------------------------------------------
// PATCH /auth/me
// ---------------------------------------------------------------------------

describe("PATCH /auth/me", () => {
  test("changes the display name, trimmed, and returns the updated Me", async () => {
    const res = await request("PATCH", "/auth/me", { name: "  Elizabeth  " });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.data.user.name, "Elizabeth");
    assert.equal(res.body.data.user.username, "liz");
    assert.equal(tables.users[0]!.name, "Elizabeth");
  });

  test("changes the avatar seed and leaves the name alone", async () => {
    const res = await request("PATCH", "/auth/me", { avatarSeed: "moonrise" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.user.avatarSeed, "moonrise");
    assert.equal(res.body.data.user.name, "Liz");
  });

  test("null or a blank string clears the avatar seed", async () => {
    assert.equal((await request("PATCH", "/auth/me", { avatarSeed: null })).body.data.user.avatarSeed, null);
    tables.users[0]!.avatarSeed = "x";
    assert.equal((await request("PATCH", "/auth/me", { avatarSeed: "   " })).body.data.user.avatarSeed, null);
  });

  test("rejects what sign-up rejects, with sign-up's messages", async () => {
    const blank = await request("PATCH", "/auth/me", { name: "   " });
    assert.equal(blank.status, 400);
    assert.deepEqual(blank.body.error, { code: "invalid_request", message: "Name is required", field: "name" });

    const long = await request("PATCH", "/auth/me", { name: "a".repeat(NAME_MAX + 1) });
    assert.equal(long.body.error.message, `Name must be at most ${NAME_MAX} characters`);

    const seed = await request("PATCH", "/auth/me", { avatarSeed: "s".repeat(AVATAR_SEED_MAX + 1) });
    assert.equal(seed.status, 400);
    assert.equal(seed.body.error.message, `Avatar seed must be at most ${AVATAR_SEED_MAX} characters`);
    assert.equal(seed.body.error.field, "avatarSeed");

    // Exactly at the limits is fine.
    assert.equal((await request("PATCH", "/auth/me", { name: "a".repeat(NAME_MAX), avatarSeed: "s".repeat(AVATAR_SEED_MAX) })).status, 200);
  });

  test("is strict: username, email or isAdmin in the body is a 400 and changes nothing", async () => {
    for (const body of [{ username: "hacker" }, { email: "x@y.z" }, { name: "Liz", isAdmin: true }]) {
      const res = await request("PATCH", "/auth/me", body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, "invalid_request");
    }
    assert.equal(tables.users[0]!.username, "liz");
    assert.equal(tables.users[0]!.isAdmin, false);
  });

  test("an empty body is a 400", async () => {
    const res = await request("PATCH", "/auth/me", {});
    assert.equal(res.status, 400);
    assert.equal(res.body.error.message, "Nothing to update");
  });

  test("signed out is a 401", async () => {
    const res = await request("PATCH", "/auth/me", { name: "Someone" }, null);
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, "unauthorized");
  });

  test("the change persists: GET /auth/me returns it", async () => {
    await request("PATCH", "/auth/me", { name: "Persisted" });
    const me = await request("GET", "/auth/me");
    assert.equal(me.body.data.user.name, "Persisted");
  });
});

// ---------------------------------------------------------------------------
// POST /auth/delete
// ---------------------------------------------------------------------------

describe("POST /auth/delete", () => {
  test("deletes the account, clears the session cookie, and the session stops working", async () => {
    const res = await request("POST", "/auth/delete", { password: PASSWORD });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true, data: null });
    assert.match(res.setCookie ?? "", new RegExp(`${SESSION_COOKIE}=;.*Max-Age=0`));
    assert.equal(tables.users.some((u) => u.id === "liz"), false);

    const me = await request("GET", "/auth/me");
    assert.equal(me.status, 401);
  });

  test("recomputes goingCount on every event the user was going to", async () => {
    await request("POST", "/auth/delete", { password: PASSWORD });
    assert.deepEqual(tables.events, [
      { id: "evt_a", goingCount: 1 },
      { id: "evt_b", goingCount: 0 },
    ]);
    assert.deepEqual(tables.attendances, [{ userId: "abe", campusEventId: "evt_a", status: "GOING" }]);
  });

  test("a wrong password is a 401 on the password field and deletes nothing", async () => {
    const res = await request("POST", "/auth/delete", { password: "not-it" });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.field, "password");
    assert.equal(tables.users.length, 2);
    assert.equal(tables.events[0]!.goingCount, 2);
  });

  test("a missing password is a 400; an extra key is a 400", async () => {
    assert.equal((await request("POST", "/auth/delete", {})).status, 400);
    assert.equal((await request("POST", "/auth/delete", { password: PASSWORD, userId: "abe" })).status, 400);
    assert.equal(tables.users.length, 2);
  });

  test("signed out is a 401", async () => {
    const res = await request("POST", "/auth/delete", { password: PASSWORD }, null);
    assert.equal(res.status, 401);
    assert.equal(tables.users.length, 2);
  });

  test("only ever deletes the signed-in user", async () => {
    await request("POST", "/auth/delete", { password: PASSWORD }, "abe");
    assert.deepEqual(
      tables.users.map((u) => u.id),
      ["liz"],
    );
  });
});
