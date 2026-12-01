/**
 * Sends one deliberate error to Sentry, to check the DSN and the scrubbing
 * end to end without breaking a real route:
 *
 *   npm run sentry:check -w backend
 *
 * The message embeds the configured DATABASE_URL on purpose. In Sentry the
 * event should read "...postgresql://user:***@host..." with no password.
 */

import { flushMonitoring, initMonitoring, reportJobError } from "./sentry.js";

try {
  process.loadEnvFile(new URL("../../../../.env", import.meta.url));
} catch (error) {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT") throw error;
}

if (!initMonitoring()) {
  console.error("SENTRY_DSN is not set, so there is nothing to send to. Set it in .env (or the platform) first.");
  process.exit(1);
}

const sample = process.env.DATABASE_URL ?? "postgresql://postgres.example:not-a-real-password@db.example.com:5432/postgres";
reportJobError(new Error(`Sentry check from ${process.env.NODE_ENV ?? "development"}: pretend we could not reach ${sample}`), "sentry-check");
await flushMonitoring(5000);
console.log("Sent a test error. It should appear in Sentry within a minute, with the database password shown as ***.");
