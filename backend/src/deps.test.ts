/**
 * The Prisma pool size picked from DATABASE_URL (WO-11).
 *
 *   npx tsx --test --test-reporter=spec src/deps.test.ts
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  DEFAULT_CONNECTION_LIMIT,
  TRANSACTION_POOLER_CONNECTION_LIMIT,
  isTransactionPooler,
  withConnectionLimit,
} from "./deps.js";

const SESSION = "postgresql://postgres.ref:pw@aws-0-us-east-1.pooler.supabase.com:5432/postgres";
const TRANSACTION = "postgresql://postgres.ref:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres";

describe("withConnectionLimit", () => {
  test("[normal] the session pooler keeps the small pool that fits Supabase's 15 clients", () => {
    assert.equal(DEFAULT_CONNECTION_LIMIT, 5);
    assert.equal(withConnectionLimit(SESSION), `${SESSION}?connection_limit=5`);
  });

  test("[normal] the transaction pooler gets the larger pool", () => {
    assert.equal(TRANSACTION_POOLER_CONNECTION_LIMIT, 20);
    assert.equal(
      withConnectionLimit(`${TRANSACTION}?pgbouncer=true`),
      `${TRANSACTION}?pgbouncer=true&connection_limit=20`,
    );
  });

  test("[edge] port 6543 without pgbouncer=true gets it added, or Prisma's prepared statements break", () => {
    assert.equal(withConnectionLimit(TRANSACTION), `${TRANSACTION}?pgbouncer=true&connection_limit=20`);
  });

  test("[edge] pgbouncer=true on another port still counts as the transaction pooler", () => {
    assert.ok(isTransactionPooler("postgresql://u:p@localhost:6432/db?pgbouncer=true"));
    assert.ok(!isTransactionPooler("postgresql://u:p@localhost:5432/db?pgbouncer=false"));
  });

  test("[edge] a connection_limit already in the URL wins", () => {
    assert.equal(withConnectionLimit(`${SESSION}?connection_limit=2`), `${SESSION}?connection_limit=2`);
    assert.equal(
      withConnectionLimit(`${TRANSACTION}?pgbouncer=true&connection_limit=8`),
      `${TRANSACTION}?pgbouncer=true&connection_limit=8`,
    );
  });

  test("[edge] no URL stays no URL, and a local database keeps the small pool", () => {
    assert.equal(withConnectionLimit(undefined), undefined);
    assert.equal(withConnectionLimit("postgresql://localhost/upto"), "postgresql://localhost/upto?connection_limit=5");
  });
});
