import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { io as connect, type Socket } from "socket.io-client";
import { CHAT_MESSAGE_EVENT, type Message } from "@upto/contracts";
import { createApp } from "../app.js";
import type { AppDeps } from "../deps.js";
import { passwordVersion, signSession, type AuthDb } from "../controllers/auth.controller.js";
import { cookieAttributes } from "./auth.route.js";
import { RATE_LIMITS } from "../middleware/rateLimit.js";
import { attachChatSocket } from "../services/chat/live.js";
import { EmailDeliveryError, createMailer, type OutgoingEmail } from "../services/email/mailer.js";
import { hashSecret } from "../services/verification/hashing.js";
import type { UserRow } from "../services/verification/db.js";
import type { ChatDb } from "../services/chat/db.js";

// ---------------------------------------------------------------------------
// A tiny in-memory user table and an app around it.
// ---------------------------------------------------------------------------

function userRow(fields: Partial<UserRow> & { id: string; username: string }): UserRow {
  const at = new Date("2026-01-01T00:00:00.000Z");
  return {
    name: fields.username, email: null, phone: null, passwordHash: null, googleId: null, avatarSeed: null,
    avatarUrl: null, isVerifiedStudent: false, campusEmail: null, campusVerifiedAt: null, classOf: null,
    isAdmin: false, createdAt: at, updatedAt: at, ...fields,
  };
}

function usersDb(rows: UserRow[]): AuthDb {
  const matches = (row: UserRow, where: Record<string, unknown>): boolean => {
    if (Array.isArray(where.OR)) return where.OR.some((clause) => matches(row, clause as Record<string, unknown>));
    return Object.entries(where).every(([key, value]) => row[key as keyof UserRow] === value);
  };
  const db: AuthDb = {
    user: {
      findUnique: async ({ where }) => rows.find((row) => row.id === where.id) ?? null,
      findFirst: async ({ where }) => rows.find((row) => matches(row, where)) ?? null,
      create: async () => { throw new Error("not used"); },
      update: async ({ where, data }) => {
        const row = rows.find((candidate) => matches(candidate, where as Record<string, unknown>));
        if (!row) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
        Object.assign(row, data);
        return row;
      },
      delete: async () => { throw new Error("not used"); },
    },
    attendance: { findMany: async () => [], count: async () => 0 },
    campusEvent: { update: async () => null },
    $transaction: async (fn) => fn(db),
  };
  return db;
}

const emptyDb = new Proxy({}, {
  get: () => new Proxy({}, { get: () => async () => null }),
});

let clock = new Date("2026-03-01T12:00:00.000Z");
const now = () => clock;

function buildApp(users: UserRow[], sent: OutgoingEmail[], sendEmail?: (email: OutgoingEmail) => Promise<void>) {
  const db = usersDb(users);
  const unused = { db: emptyDb, now, currentUserId: () => null };
  const deps = {
    auth: { db, now, webOrigin: "https://upto.example", sendEmail: sendEmail ?? (async (email) => { sent.push(email); }) },
    verification: { ...unused, deliverCode: async () => undefined, startSession: () => undefined },
    events: unused, uptos: unused, drops: unused, chat: unused, admin: unused,
  } as unknown as AppDeps;
  return createApp(deps);
}

async function listen(app: ReturnType<typeof createApp>): Promise<{ server: Server; url: string }> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

function sessionCookie(response: Response): string | null {
  const cookies = response.headers.getSetCookie().filter((line) => line.startsWith("upto_session="));
  const last = cookies.at(-1);
  if (!last) return null;
  const value = last.split(";")[0]!;
  return value === "upto_session=" ? "" : value;
}

const post = (url: string, body: unknown, cookie?: string) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

const tokenFrom = (email: OutgoingEmail) => decodeURIComponent(/token=([^\s]+)/.exec(email.text)![1]!);

// ---------------------------------------------------------------------------

describe("password reset (POST /auth/forgot, POST /auth/reset)", () => {
  const sent: OutgoingEmail[] = [];
  let users: UserRow[];
  let server: Server;
  let url: string;

  before(async () => {
    users = [
      userRow({ id: "u1", username: "abe", email: "abe@gmail.com", campusEmail: "abe@scu.edu", passwordHash: await hashSecret("oldpass1") }),
      userRow({ id: "u2", username: "seed01", email: "seed01@scu.edu" }), // no password yet
    ];
    ({ server, url } = await listen(buildApp(users, sent)));
  });
  after(() => close(server));

  test("[normal] the full flow: email, link, new password, old one refused", async () => {
    sent.length = 0;
    const forgot = await post(`${url}/auth/forgot`, { email: "abe@gmail.com" });
    assert.equal(forgot.status, 200);
    assert.deepEqual(await forgot.json(), { ok: true, data: null });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, "abe@gmail.com");
    assert.match(sent[0]!.text, /https:\/\/upto\.example\/reset-password\?token=/);

    const reset = await post(`${url}/auth/reset`, { token: tokenFrom(sent[0]!), password: "newpass1" });
    assert.equal(reset.status, 200);
    const body = await reset.json() as { ok: boolean; data: { user: { id: string } } };
    assert.equal(body.data.user.id, "u1");
    assert.ok(sessionCookie(reset), "the resetting device is signed in");

    assert.equal((await post(`${url}/auth/signin`, { identifier: "abe", password: "oldpass1" })).status, 401);
    assert.equal((await post(`${url}/auth/signin`, { identifier: "abe", password: "newpass1" })).status, 200);
  });

  test("[edge] the campus email works too, and an account with no password can set one", async () => {
    sent.length = 0;
    await post(`${url}/auth/forgot`, { email: "ABE@scu.edu" });
    assert.equal(sent[0]?.to, "abe@scu.edu");

    await post(`${url}/auth/forgot`, { email: "seed01@scu.edu" });
    const reset = await post(`${url}/auth/reset`, { token: tokenFrom(sent[1]!), password: "seedpass" });
    assert.equal(reset.status, 200);
    assert.equal((await post(`${url}/auth/signin`, { identifier: "seed01", password: "seedpass" })).status, 200);
  });

  test("[invalid] a used link, an expired link and a forged link are all 410 expired", async () => {
    sent.length = 0;
    await post(`${url}/auth/forgot`, { email: "abe@gmail.com" });
    const token = tokenFrom(sent[0]!);
    assert.equal((await post(`${url}/auth/reset`, { token, password: "another1" })).status, 200);

    const reused = await post(`${url}/auth/reset`, { token, password: "another2" });
    assert.equal(reused.status, 410);
    assert.equal(((await reused.json()) as { error: { code: string } }).error.code, "expired");

    await post(`${url}/auth/forgot`, { email: "abe@gmail.com" });
    const late = tokenFrom(sent[1]!);
    clock = new Date(clock.getTime() + 61 * 60 * 1000);
    assert.equal((await post(`${url}/auth/reset`, { token: late, password: "another3" })).status, 410);

    const [payload] = late.split(".");
    assert.equal((await post(`${url}/auth/reset`, { token: `${payload}.forged`, password: "another3" })).status, 410);
  });

  test("[invalid] an unknown email is still 200 and sends nothing; bad bodies are 400", async () => {
    sent.length = 0;
    const unknown = await post(`${url}/auth/forgot`, { email: "nobody@scu.edu" });
    assert.equal(unknown.status, 200);
    assert.deepEqual(await unknown.json(), { ok: true, data: null });
    assert.equal(sent.length, 0);

    assert.equal((await post(`${url}/auth/forgot`, { email: "not an email" })).status, 400);
    assert.equal((await post(`${url}/auth/forgot`, { email: "abe@gmail.com", extra: 1 })).status, 400);
    assert.equal((await post(`${url}/auth/reset`, { token: "x.y", password: "short" })).status, 400);
  });

  test("[invalid] a reset signs out every other session", async () => {
    sent.length = 0;
    const signIn = await post(`${url}/auth/signin`, { identifier: "seed01", password: "seedpass" });
    const oldCookie = sessionCookie(signIn)!;
    assert.equal((await fetch(`${url}/auth/me`, { headers: { cookie: oldCookie } })).status, 200);

    await post(`${url}/auth/forgot`, { email: "seed01@scu.edu" });
    await post(`${url}/auth/reset`, { token: tokenFrom(sent[0]!), password: "seedpass2" });

    const stale = await fetch(`${url}/auth/me`, { headers: { cookie: oldCookie } });
    assert.equal(stale.status, 401);
    assert.equal(sessionCookie(stale), "", "the stale cookie is cleared");
  });
});

describe("sessions", () => {
  let server: Server;
  let url: string;
  let users: UserRow[];

  before(async () => {
    users = [userRow({ id: "u1", username: "abe", passwordHash: await hashSecret("oldpass1") })];
    ({ server, url } = await listen(buildApp(users, [])));
  });
  after(() => close(server));

  test("[normal] a short session from the account switch is swapped for a full one", async () => {
    const short = `upto_session=${encodeURIComponent(signSession("u1", now()))}`;
    const response = await fetch(`${url}/auth/me`, { headers: { cookie: short } });
    assert.equal(response.status, 200);
    const upgraded = response.headers.getSetCookie().find((line) => line.startsWith("upto_session="))!;
    assert.match(upgraded, /Max-Age=2592000/);
  });

  test("[invalid] a cookie from before fingerprints, or for a deleted account, is signed out", async () => {
    // Signed correctly (tests run with the dev secret), but a 30-day session
    // with no fingerprint is from the old scheme.
    const legacyPayload = Buffer.from(JSON.stringify({ uid: "u1", exp: now().getTime() + 30 * 86_400_000 })).toString("base64url");
    const signature = createHmac("sha256", "upto-dev-only-session-secret").update(legacyPayload).digest("base64url");
    const legacy = await fetch(`${url}/auth/me`, { headers: { cookie: `upto_session=${legacyPayload}.${signature}` } });
    assert.equal(legacy.status, 401);

    const pinned = `upto_session=${encodeURIComponent(signSession("u1", now(), passwordVersion(users[0]!.passwordHash)))}`;
    assert.equal((await fetch(`${url}/auth/me`, { headers: { cookie: pinned } })).status, 200);

    const ghost = `upto_session=${encodeURIComponent(signSession("gone", now(), "whatever"))}`;
    assert.equal((await fetch(`${url}/auth/me`, { headers: { cookie: ghost } })).status, 401);
  });

  test("[normal] cookie attributes: Lax locally and in production, None only when asked", () => {
    assert.equal(cookieAttributes({}), "SameSite=Lax");
    assert.equal(cookieAttributes({ NODE_ENV: "production" }), "SameSite=Lax; Secure");
    assert.equal(cookieAttributes({ COOKIE_SAMESITE: "none" }), "SameSite=None; Secure");
  });
});

describe("rate limits", () => {
  test("[invalid] past the limit a route is 429 rate_limited, in the usual envelope", async () => {
    const { server, url } = await listen(buildApp([], []));
    try {
      const limit = RATE_LIMITS.find((entry) => entry.route === "POST /auth/forgot")!.limit;
      for (let i = 0; i < limit; i += 1) {
        assert.equal((await post(`${url}/auth/forgot`, { email: "x@scu.edu" })).status, 200);
      }
      const blocked = await post(`${url}/auth/forgot`, { email: "x@scu.edu" });
      assert.equal(blocked.status, 429);
      assert.deepEqual(await blocked.json(), {
        ok: false,
        error: { code: "rate_limited", message: "Too many tries. Wait a few minutes and try again." },
      });
      // Other routes have their own budgets.
      assert.equal((await post(`${url}/auth/signin`, { identifier: "x", password: "whatever" })).status, 401);
    } finally {
      await close(server);
    }
  });
});

describe("email", () => {
  const email: OutgoingEmail = { to: "abe@scu.edu", subject: "Hi", text: "Body" };

  test("[normal] with no mail account, development logs the email and production refuses", async () => {
    const logged: string[] = [];
    await createMailer({}, undefined, (line) => logged.push(line))(email);
    assert.match(logged[0]!, /abe@scu\.edu/);
    await assert.rejects(createMailer({ NODE_ENV: "production" })(email), EmailDeliveryError);
  });

  test("[normal] with a mail account, it sends over SMTP; a failure is an EmailDeliveryError", async () => {
    const opened: unknown[] = [];
    const sent: unknown[] = [];
    const env = { EMAIL_USER: "upto@gmail.com", EMAIL_APP_PASSWORD: "abcd efgh ijkl mnop" };
    await createMailer(env, (options) => {
      opened.push(options);
      return { sendMail: async (message) => { sent.push(message); } };
    })(email);
    assert.deepEqual(opened, [{
      host: "smtp.gmail.com", port: 465, secure: true,
      auth: { user: "upto@gmail.com", pass: "abcdefghijklmnop" },
    }]);
    assert.deepEqual(sent, [{ from: "UpTo <upto@gmail.com>", to: "abe@scu.edu", subject: "Hi", text: "Body" }]);

    const failing = () => ({ sendMail: async () => { throw new Error("535 bad credentials"); } });
    await assert.rejects(createMailer(env, failing)(email), EmailDeliveryError);
  });

  test("[edge] a failed reset email still answers 200, so it can't reveal the account", async () => {
    const users = [userRow({ id: "u1", username: "abe", email: "abe@gmail.com" })];
    const { server, url } = await listen(buildApp(users, [], async () => { throw new EmailDeliveryError("down"); }));
    try {
      assert.equal((await post(`${url}/auth/forgot`, { email: "abe@gmail.com" })).status, 200);
    } finally {
      await close(server);
    }
  });
});

describe("live chat socket", () => {
  test("[normal] room members get message:new; others and bad tokens don't", async () => {
    const chatDb = {
      room: {
        findUnique: async () => ({ id: "r1", members: [{ userId: "u1" }, { userId: "u2" }] }),
      },
    } as unknown as ChatDb;
    const server = createServer();
    const live = attachChatSocket(server, { db: chatDb, now: () => new Date(), origin: "http://localhost:3000" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const { signSocketToken } = await import("../controllers/auth.controller.js");
    const join = (userId: string) =>
      new Promise<Socket>((resolve, reject) => {
        const socket = connect(url, { auth: { token: signSocketToken(userId, new Date()) }, transports: ["websocket"] });
        socket.on("connect", () => resolve(socket));
        socket.on("connect_error", reject);
      });

    const [one, two, outsider] = await Promise.all([join("u1"), join("u2"), join("u3")]);
    try {
      const got: Record<string, Message[]> = { u1: [], u2: [], u3: [] };
      one.on(CHAT_MESSAGE_EVENT, (message: Message) => got.u1!.push(message));
      two.on(CHAT_MESSAGE_EVENT, (message: Message) => got.u2!.push(message));
      outsider.on(CHAT_MESSAGE_EVENT, (message: Message) => got.u3!.push(message));

      const message = { id: "m1", roomId: "r1", content: "hi" } as Message;
      await live.publish(message);
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(got.u1!.length, 1);
      assert.equal(got.u2![0]!.content, "hi");
      assert.equal(got.u3!.length, 0);

      const refused = await new Promise<string>((resolve) => {
        const socket = connect(url, { auth: { token: "nope" }, transports: ["websocket"] });
        socket.on("connect_error", (error) => {
          socket.close();
          resolve(error.message);
        });
      });
      assert.equal(refused, "unauthorized");
    } finally {
      for (const socket of [one, two, outsider]) socket.close();
      await live.close();
    }
  });
});
