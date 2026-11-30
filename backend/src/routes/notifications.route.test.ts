/**
 * WO-14: /notifications/* over HTTP, and the reminder job, against a small
 * in-memory database and a recording push sender. No keys, no network.
 *
 *   npx tsx --test --test-reporter=spec src/routes/notifications.route.test.ts
 */

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, describe, test } from "node:test";
import express from "express";
import type { DueAttendanceRow, NotificationRow, NotificationsDb, PushSubscriptionRow } from "../services/notifications/db.js";
import type { PushPayload, PushResult, PushSender } from "../services/notifications/push.js";
import { vapidFromEnv } from "../services/notifications/push.js";
import { REMINDER_KIND, eventHref, sendEventReminders } from "../services/notifications/reminders.js";
import { notificationsRouter } from "./notifications.route.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// Fake database
// ---------------------------------------------------------------------------

type Attendance = { userId: string; eventId: string; status: "GOING" | "INTERESTED" | "NOT_GOING" };
type Event = { id: string; title: string; location: string; startsAt: Date; reviewStatus: string };

const t = {
  notifications: [] as NotificationRow[],
  subs: [] as PushSubscriptionRow[],
  attendances: [] as Attendance[],
  events: [] as Event[],
  seq: 0,
};

const id = (prefix: string) => `${prefix}_${++t.seq}`;

function matches(row: Record<string, any>, where: Record<string, any>) {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

const db: NotificationsDb = {
  notification: {
    async findMany({ where, take }) {
      return t.notifications
        .filter((n) => matches(n, where))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, take);
    },
    async findFirst({ where }) {
      return t.notifications.find((n) => matches(n, where)) ?? null;
    },
    async count({ where }) {
      return t.notifications.filter((n) => matches(n, where)).length;
    },
    async create({ data }) {
      const row: NotificationRow = { id: id("ntf"), readAt: null, createdAt: new Date(NOW.getTime() + t.seq), ...data };
      t.notifications.push(row);
      return row;
    },
    async updateMany({ where, data }) {
      const rows = t.notifications.filter((n) => matches(n, where));
      for (const row of rows) Object.assign(row, data);
      return { count: rows.length };
    },
  },
  pushSubscription: {
    async findMany({ where }) {
      return t.subs.filter((s) => s.userId === where.userId);
    },
    async upsert({ where, create, update }) {
      const existing = t.subs.find((s) => s.endpoint === where.endpoint);
      if (existing) return Object.assign(existing, update);
      const row = { id: id("sub"), createdAt: NOW, ...create };
      t.subs.push(row);
      return row;
    },
    async deleteMany({ where }) {
      const before = t.subs.length;
      t.subs = t.subs.filter((s) => !matches(s, where));
      return { count: before - t.subs.length };
    },
  },
  attendance: {
    async findMany({ where }) {
      const w = where as any;
      const rows: DueAttendanceRow[] = [];
      for (const a of t.attendances) {
        if (a.status !== w.status) continue;
        const event = t.events.find((e) => e.id === a.eventId)!;
        if (event.reviewStatus !== w.event.reviewStatus) continue;
        if (!(event.startsAt > w.event.startsAt.gt && event.startsAt <= w.event.startsAt.lte)) continue;
        rows.push({ userId: a.userId, event: { id: event.id, title: event.title, location: event.location, startsAt: event.startsAt } });
      }
      return rows;
    },
  },
};

// A push sender that records what it was asked to send.
class RecordingPush implements PushSender {
  sent: Array<{ endpoint: string; payload: PushPayload }> = [];
  outcomes = new Map<string, PushResult>();
  async send(subscription: { endpoint: string }, payload: PushPayload) {
    this.sent.push({ endpoint: subscription.endpoint, payload });
    return this.outcomes.get(subscription.endpoint) ?? "sent";
  }
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const NOW = new Date("2026-12-01T00:00:00.000Z"); // 4:00 p.m. Pacific, Nov 30
const now = () => NOW;
const PUBLIC_KEY = "BPublicKeyForTests_abc123";
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";
const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };

let vapidPublicKey: string | null = PUBLIC_KEY;
const currentUserId = (request: express.Request) => request.header("x-user-id") ?? null;
const app = express();
app.use(express.json());
app.use(
  notificationsRouter({
    db,
    now,
    currentUserId,
    get vapidPublicKey() {
      return vapidPublicKey;
    },
  }),
);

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

beforeEach(() => {
  t.notifications = [];
  t.subs = [];
  t.attendances = [];
  t.events = [];
  t.seq = 0;
  vapidPublicKey = PUBLIC_KEY;
});

async function request(method: string, path: string, body?: unknown, as: string | null = "liz") {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(as ? { "x-user-id": as } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
}

const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

describe("GET /notifications and POST /notifications/read", () => {
  test("lists only my notifications, newest first, with an unread count", async () => {
    await db.notification.create({ data: { userId: "liz", kind: "k", title: "First", body: null, href: null } });
    await db.notification.create({ data: { userId: "abe", kind: "k", title: "Not mine", body: null, href: null } });
    await db.notification.create({ data: { userId: "liz", kind: "k", title: "Second", body: "b", href: "/home" } });

    const res = await request("GET", "/notifications");
    assert.equal(res.status, 200);
    assert.equal(res.body.data.unreadCount, 2);
    assert.deepEqual(
      res.body.data.notifications.map((n: any) => n.title),
      ["Second", "First"],
    );
    const [second] = res.body.data.notifications;
    assert.deepEqual(Object.keys(second).sort(), ["body", "createdAt", "href", "id", "kind", "readAt", "title"]);
    assert.equal(typeof second.createdAt, "string");
  });

  test("marking read clears my unread count and nobody else's", async () => {
    await db.notification.create({ data: { userId: "liz", kind: "k", title: "a", body: null, href: null } });
    await db.notification.create({ data: { userId: "abe", kind: "k", title: "b", body: null, href: null } });
    assert.equal((await request("POST", "/notifications/read", {})).status, 200);
    assert.equal((await request("GET", "/notifications")).body.data.unreadCount, 0);
    assert.equal((await request("GET", "/notifications", undefined, "abe")).body.data.unreadCount, 1);
    assert.equal(typeof (await request("GET", "/notifications")).body.data.notifications[0].readAt, "string");
  });

  test("signed out is a 401", async () => {
    assert.equal((await request("GET", "/notifications", undefined, null)).status, 401);
    assert.equal((await request("POST", "/notifications/read", {}, null)).status, 401);
  });

  test("mark read is strict", async () => {
    assert.equal((await request("POST", "/notifications/read", { ids: ["x"] })).status, 400);
  });
});

describe("push key and subscriptions", () => {
  test("the key endpoint returns the public key, or null when push is off, signed out or in", async () => {
    assert.deepEqual((await request("GET", "/notifications/push/key", undefined, null)).body, { ok: true, data: { publicKey: PUBLIC_KEY } });
    vapidPublicKey = null;
    assert.deepEqual((await request("GET", "/notifications/push/key")).body.data, { publicKey: null });
  });

  test("subscribe stores the browser; subscribing again updates rather than duplicates", async () => {
    assert.equal((await request("POST", "/notifications/push/subscribe", { endpoint: ENDPOINT, keys: KEYS })).status, 200);
    assert.equal((await request("POST", "/notifications/push/subscribe", { endpoint: ENDPOINT, keys: KEYS })).status, 200);
    assert.equal(t.subs.length, 1);
    assert.equal(t.subs[0]!.userId, "liz");
  });

  test("the same browser signing into another account moves the subscription", async () => {
    await request("POST", "/notifications/push/subscribe", { endpoint: ENDPOINT, keys: KEYS }, "liz");
    await request("POST", "/notifications/push/subscribe", { endpoint: ENDPOINT, keys: KEYS }, "abe");
    assert.equal(t.subs.length, 1);
    assert.equal(t.subs[0]!.userId, "abe");
  });

  test("rejects bad bodies: http endpoint, missing keys, extra keys, expirationTime", async () => {
    const bad = [
      { endpoint: "http://insecure.example/push", keys: KEYS },
      { endpoint: "not a url", keys: KEYS },
      { endpoint: ENDPOINT },
      { endpoint: ENDPOINT, keys: { p256dh: KEYS.p256dh } },
      { endpoint: ENDPOINT, keys: { ...KEYS, extra: "x" } },
      { endpoint: ENDPOINT, keys: KEYS, expirationTime: null },
      { endpoint: ENDPOINT, keys: { p256dh: "has spaces!", auth: KEYS.auth } },
    ];
    for (const body of bad) {
      const res = await request("POST", "/notifications/push/subscribe", body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, "invalid_request");
    }
    assert.equal(t.subs.length, 0);
  });

  test("subscribe is refused when push isn't configured, and when signed out", async () => {
    vapidPublicKey = null;
    assert.equal((await request("POST", "/notifications/push/subscribe", { endpoint: ENDPOINT, keys: KEYS })).status, 400);
    vapidPublicKey = PUBLIC_KEY;
    assert.equal((await request("POST", "/notifications/push/subscribe", { endpoint: ENDPOINT, keys: KEYS }, null)).status, 401);
    assert.equal(t.subs.length, 0);
  });

  test("unsubscribe turns it off, and only for the caller's own subscription", async () => {
    await request("POST", "/notifications/push/subscribe", { endpoint: ENDPOINT, keys: KEYS }, "liz");
    await request("POST", "/notifications/push/unsubscribe", { endpoint: ENDPOINT }, "abe");
    assert.equal(t.subs.length, 1, "someone else cannot switch off my browser");
    assert.equal((await request("POST", "/notifications/push/unsubscribe", { endpoint: ENDPOINT })).status, 200);
    assert.equal(t.subs.length, 0);
  });
});

// ---------------------------------------------------------------------------
// The reminder job
// ---------------------------------------------------------------------------

describe("sendEventReminders", () => {
  beforeEach(() => {
    t.events = [
      { id: "evt_soon", title: "Boba social", location: "Benson", startsAt: minutes(45), reviewStatus: "APPROVED" },
      { id: "evt_edge", title: "Edge", location: "Library", startsAt: minutes(60), reviewStatus: "APPROVED" },
      { id: "evt_later", title: "Later", location: "Malley", startsAt: minutes(61), reviewStatus: "APPROVED" },
      { id: "evt_started", title: "Started", location: "Lawn", startsAt: minutes(0), reviewStatus: "APPROVED" },
      { id: "evt_pending", title: "Pending", location: "Lawn", startsAt: minutes(30), reviewStatus: "PENDING" },
    ];
    t.subs = [
      { id: "sub_liz_phone", userId: "liz", endpoint: "https://push.example/liz-phone", p256dh: "a", auth: "b", createdAt: NOW },
      { id: "sub_liz_laptop", userId: "liz", endpoint: "https://push.example/liz-laptop", p256dh: "a", auth: "b", createdAt: NOW },
    ];
  });

  test("reminds GOING attendees of approved events starting within the hour, once each", async () => {
    t.attendances = [
      { userId: "liz", eventId: "evt_soon", status: "GOING" },
      { userId: "liz", eventId: "evt_edge", status: "GOING" },
      { userId: "liz", eventId: "evt_later", status: "GOING" },
      { userId: "liz", eventId: "evt_started", status: "GOING" },
      { userId: "liz", eventId: "evt_pending", status: "GOING" },
      { userId: "abe", eventId: "evt_soon", status: "INTERESTED" },
      { userId: "edrick", eventId: "evt_soon", status: "NOT_GOING" },
    ];
    const push = new RecordingPush();
    const result = await sendEventReminders({ db, now, push });

    assert.deepEqual(
      t.notifications.map((n) => [n.userId, n.href]),
      [
        ["liz", eventHref("evt_soon")],
        ["liz", eventHref("evt_edge")],
      ],
    );
    const soon = t.notifications[0]!;
    assert.equal(soon.kind, REMINDER_KIND);
    assert.equal(soon.title, "Boba social starts soon");
    assert.equal(soon.body, "4:45 p.m. · Benson");
    assert.equal(soon.href, "/discover?event=evt_soon");

    // Two events x two browsers.
    assert.equal(push.sent.length, 4);
    assert.deepEqual(push.sent[0]!.payload, {
      title: "Boba social starts soon",
      body: "4:45 p.m. · Benson",
      href: "/discover?event=evt_soon",
      tag: "event-evt_soon",
    });
    assert.deepEqual(result, { reminded: 2, pushed: 4, pruned: 0, failed: 0 });

    // Running again at the same moment sends nothing new.
    const again = await sendEventReminders({ db, now, push });
    assert.deepEqual(again, { reminded: 0, pushed: 0, pruned: 0, failed: 0 });
    assert.equal(t.notifications.length, 2);

    // Ten minutes on, evt_later has entered the hour: only it goes out.
    const later = await sendEventReminders({ db, now: () => minutes(10), push });
    assert.deepEqual(later, { reminded: 1, pushed: 2, pruned: 0, failed: 0 });
    assert.equal(t.notifications.at(-1)!.href, eventHref("evt_later"));
  });

  test("deletes subscriptions the push service says are gone, keeps ones that failed", async () => {
    t.attendances = [{ userId: "liz", eventId: "evt_soon", status: "GOING" }];
    const push = new RecordingPush();
    push.outcomes.set("https://push.example/liz-phone", "gone");
    push.outcomes.set("https://push.example/liz-laptop", "failed");
    const result = await sendEventReminders({ db, now, push });
    assert.deepEqual(result, { reminded: 1, pushed: 0, pruned: 1, failed: 1 });
    assert.deepEqual(
      t.subs.map((s) => s.id),
      ["sub_liz_laptop"],
    );
  });

  test("without push configured, still writes the in-app notification", async () => {
    t.attendances = [{ userId: "liz", eventId: "evt_soon", status: "GOING" }];
    const result = await sendEventReminders({ db, now, push: null });
    assert.deepEqual(result, { reminded: 1, pushed: 0, pruned: 0, failed: 0 });
    assert.equal(t.notifications.length, 1);
  });

  test("a user who turned notifications off gets the in-app reminder and no push", async () => {
    t.subs = [];
    t.attendances = [{ userId: "liz", eventId: "evt_soon", status: "GOING" }];
    const push = new RecordingPush();
    await sendEventReminders({ db, now, push });
    assert.equal(push.sent.length, 0);
    assert.equal(t.notifications.length, 1);
  });
});

describe("vapidFromEnv", () => {
  test("is null unless both keys are set; the subject has a default", () => {
    assert.equal(vapidFromEnv({}), null);
    assert.equal(vapidFromEnv({ VAPID_PUBLIC_KEY: "pub" }), null);
    assert.equal(vapidFromEnv({ VAPID_PUBLIC_KEY: " ", VAPID_PRIVATE_KEY: "priv" }), null);
    assert.deepEqual(vapidFromEnv({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:a@b.c" }), {
      publicKey: "pub",
      privateKey: "priv",
      subject: "mailto:a@b.c",
    });
  });
});
