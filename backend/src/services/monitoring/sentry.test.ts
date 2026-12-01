/**
 * Error monitoring: off without a DSN, and nothing secret in what it sends.
 *
 *   npx tsx --test --test-reporter=spec src/services/monitoring/sentry.test.ts
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, describe, mock, test } from "node:test";
import * as Sentry from "@sentry/node";
import { createApp } from "../../app.js";
import type { AppDeps } from "../../deps.js";
import {
  flushMonitoring,
  initMonitoring,
  monitoringEnabled,
  reportServerError,
  scrubText,
  scrubValue,
  secretsFromEnv,
} from "./sentry.js";

const DATABASE_URL = "postgresql://postgres.ref:hunter2-pa%24%24@aws-0-us-east-1.pooler.supabase.com:6543/postgres?pgbouncer=true";
const SESSION_SECRET = "c2Vzc2lvbi1zZWNyZXQtZm9yLXRlc3RzLW9ubHk=";

describe("without SENTRY_DSN", () => {
  test("[normal] monitoring stays off and reporting is a no-op", () => {
    assert.equal(initMonitoring({ env: {} }), false);
    assert.equal(monitoringEnabled(), false);
    assert.doesNotThrow(() => reportServerError(new Error("boom"), { method: "GET", path: "/events" }));
  });

  test("[edge] a blank DSN counts as unset", () => {
    assert.equal(initMonitoring({ env: { SENTRY_DSN: "   " } }), false);
  });
});

describe("scrubbing", () => {
  const secrets = secretsFromEnv({ DATABASE_URL, SESSION_SECRET });

  test("[normal] any database URL has its password masked, as in the log line", () => {
    const text = scrubText("Can't reach database at postgresql://someone:else@db.example.com:5432/x", secrets);
    assert.equal(text, "Can't reach database at postgresql://someone:***@db.example.com:5432/x");
  });

  test("[normal] the configured secrets are masked wherever they appear, even outside a URL", () => {
    const text = scrubText(`password hunter2-pa$$ and hunter2-pa%24%24, secret ${SESSION_SECRET}`, secrets);
    assert.ok(!text.includes("hunter2"));
    assert.ok(!text.includes(SESSION_SECRET));
  });

  test("[normal] nested values are scrubbed and cookie and authorization headers dropped", () => {
    const event = {
      exception: { values: [{ value: `at ${DATABASE_URL}`, stacktrace: { frames: [{ vars: { url: DATABASE_URL } }] } }] },
      request: { headers: { Cookie: "upto_session=abc", Authorization: "Bearer x", "user-agent": "test" } },
    };
    const scrubbed = scrubValue(event, secrets);
    const json = JSON.stringify(scrubbed);
    assert.ok(!json.includes("hunter2"));
    assert.ok(!json.includes("upto_session"));
    assert.ok(!json.includes("Bearer"));
    assert.equal(scrubbed.request.headers["user-agent"], "test");
  });
});

describe("with SENTRY_DSN", () => {
  const sent: unknown[] = [];
  after(async () => {
    await Sentry.close(1000);
  });

  test("[normal] a 500 reaches Sentry with its route, and with no credentials in it", async () => {
    const enabled = initMonitoring({
      env: { SENTRY_DSN: "https://public@o0.ingest.sentry.io/0", DATABASE_URL, SESSION_SECRET, NODE_ENV: "test" },
      transport: () => ({
        send: async (envelope) => {
          sent.push(envelope);
          return {};
        },
        flush: async () => true,
      }),
    });
    assert.equal(enabled, true);

    const failingDb = new Proxy({}, {
      get: () => new Proxy({}, {
        get: () => async () => {
          throw new Error(`Can't reach database at ${DATABASE_URL} (session ${SESSION_SECRET})`);
        },
      }),
    });
    const now = () => new Date("2026-01-01T12:00:00.000Z");
    const app = createApp({
      events: { db: failingDb, now, currentUserId: () => null },
      auth: { db: failingDb, now },
    } as unknown as AppDeps);
    const server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const logged = mock.method(console, "error", () => undefined);
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/events?when=now`, {
        headers: { cookie: "upto_session=signed-cookie-value" },
      });
      assert.equal(response.status, 500);
      assert.equal(logged.mock.callCount(), 1, "the stdout log still happens");
    } finally {
      logged.mock.restore();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await flushMonitoring();

    // Envelopes are [headers, [[itemHeader, payload], ...]]; sessions ride alongside errors.
    const events = sent.filter((envelope) =>
      (envelope as [unknown, [{ type: string }, unknown][]])[1].some(([item]) => item.type === "event"),
    );
    assert.equal(events.length, 1);
    const json = JSON.stringify(sent);
    assert.match(json, /Can't reach database/);
    assert.match(json, /"route":"\/events"/);
    assert.match(json, /postgres\.ref:\*\*\*@/);
    for (const leaked of ["hunter2", SESSION_SECRET, "signed-cookie-value"]) {
      assert.ok(!json.includes(leaked), `${leaked} must not reach Sentry`);
    }
  });
});
