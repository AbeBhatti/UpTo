/**
 * Prisma's default pool is CPUs x 2 + 1 connections (21 on a 10-core laptop),
 * but Supabase's session pooler (port 5432) allows 15 clients in total,
 * shared by every backend, seed and CLI pointed at the project. Over the
 * limit, queries fail with EMAXCONNSESSION. So on the session pooler the pool
 * is capped at DEFAULT_CONNECTION_LIMIT.
 *
 * The transaction pooler (port 6543) hands a real connection to a client only
 * for the length of one transaction, so it accepts far more clients (200 on
 * the free plan) on the same 15 database connections. The app runs there in
 * production with TRANSACTION_POOLER_CONNECTION_LIMIT. It needs
 * pgbouncer=true, which turns off Prisma's prepared statements; that is added
 * if missing. Migrations cannot run through it: they use DIRECT_URL, the
 * session pooler (see .env.example).
 *
 * A connection_limit already in DATABASE_URL always wins.
 */
export const DEFAULT_CONNECTION_LIMIT = 5;
export const TRANSACTION_POOLER_CONNECTION_LIMIT = 20;
const TRANSACTION_POOLER_PORT = "6543";

/** Is this URL Supabase's transaction pooler (port 6543, or flagged pgbouncer=true)? */
export function isTransactionPooler(url: string): boolean {
  if (/[?&]pgbouncer=true(&|$)/.test(url)) return true;
  try {
    return new URL(url).port === TRANSACTION_POOLER_PORT;
  } catch {
    return false;
  }
}

/** `limit` overrides the default for this pooler; a CLI job that runs one query at a time passes 1. */
export function withConnectionLimit(url: string | undefined, limit?: number): string | undefined {
  if (!url) return url;
  const pooled = isTransactionPooler(url);
  let result = url;
  const append = (param: string) => {
    result = `${result}${result.includes("?") ? "&" : "?"}${param}`;
  };
  if (pooled && !/[?&]pgbouncer=/.test(result)) append("pgbouncer=true");
  if (!/[?&]connection_limit=/.test(result)) {
    append(`connection_limit=${limit ?? (pooled ? TRANSACTION_POOLER_CONNECTION_LIMIT : DEFAULT_CONNECTION_LIMIT)}`);
  }
  return result;
}
