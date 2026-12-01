/**
 * LiveWhale import: fetches SCU's events calendar and writes it through the
 * importer. Run by hand, or on a schedule (a Render Cron Job in production):
 *
 *   npm run import:events -w backend                       # from the repo root
 *   npm run import:events                                  # from backend/
 *   npm run import:events -- --file saved.json             # a saved response instead of fetching
 *
 * New events land APPROVED and show in the feed right away; admins can still
 * reject them. Re-running is safe:
 * rows are matched on (source, externalId), so a second run updates instead
 * of duplicating and keeps each event's review status and going count.
 *
 * Exit codes, so a scheduler can tell what went wrong:
 *   0  imported (skipped events, which the log lists, are not a failure)
 *   1  the import itself failed (database error or a bug); details in the log
 *   2  configuration: DATABASE_URL missing, or bad arguments
 *   3  the calendar was unreachable or answered with something unusable;
 *      nothing was written, try again later or use --file
 *
 * Env: DATABASE_URL (the repo-root .env is read if present), LIVEWHALE_URL to
 * override the feed (the EventSource row is keyed on that URL, so changing it
 * starts a new source), SENTRY_DSN to report failures.
 */

import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { withConnectionLimit } from "../../dbUrl.js";
import { flushMonitoring, initMonitoring, reportJobError, scrubText, secretsFromEnv } from "../monitoring/sentry.js";
import { importLiveWhale, type ImporterDb } from "./importer.js";
import { LIVEWHALE_FEED_URL, type LiveWhaleResponse } from "./livewhale.js";

const EXIT = { ok: 0, failed: 1, config: 2, feed: 3 } as const;

class ExitError extends Error {
  constructor(message: string, readonly code: number) {
    super(message);
  }
}

const log = (message: string) => console.log(`[import] ${message}`);

try {
  process.loadEnvFile(new URL("../../../../.env", import.meta.url));
} catch (error) {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT") throw error;
}

async function load(feedUrl: string): Promise<{ response: LiveWhaleResponse; from: string }> {
  const fileFlag = process.argv.indexOf("--file");
  if (fileFlag !== -1) {
    const path = process.argv[fileFlag + 1];
    if (!path) throw new ExitError("--file needs a path", EXIT.config);
    try {
      return { response: JSON.parse(await readFile(path, "utf8")) as LiveWhaleResponse, from: path };
    } catch (error) {
      throw new ExitError(`Couldn't read ${path}: ${error instanceof Error ? error.message : error}`, EXIT.config);
    }
  }
  // One request, no retry: if the calendar is down, the next scheduled run tries again.
  let response: Response;
  try {
    response = await fetch(feedUrl, { signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new ExitError(`Couldn't reach LiveWhale at ${feedUrl}: ${error instanceof Error ? error.message : error}`, EXIT.feed);
  }
  if (!response.ok) throw new ExitError(`LiveWhale answered ${response.status} for ${feedUrl}`, EXIT.feed);
  try {
    return { response: (await response.json()) as LiveWhaleResponse, from: feedUrl };
  } catch {
    throw new ExitError(`LiveWhale's answer from ${feedUrl} was not JSON`, EXIT.feed);
  }
}

async function main(): Promise<number> {
  if (!process.env.DATABASE_URL) throw new ExitError("Set DATABASE_URL first (repo-root .env, or the environment).", EXIT.config);
  const started = Date.now();
  const feedUrl = process.env.LIVEWHALE_URL ?? LIVEWHALE_FEED_URL;
  const { response, from } = await load(feedUrl);
  if (!Array.isArray(response?.data)) throw new ExitError(`No "data" list in the feed from ${from}`, EXIT.feed);
  log(`Read ${response.data.length} events from ${from}`);

  // The importer runs one query at a time, so one connection is plenty and
  // leaves Supabase's limit to the backend.
  const prisma = new PrismaClient({ datasourceUrl: withConnectionLimit(process.env.DATABASE_URL, 1) });
  try {
    const result = await importLiveWhale(prisma as unknown as ImporterDb, feedUrl, response, new Date());
    log(
      `Done in ${((Date.now() - started) / 1000).toFixed(1)} s: ${result.created} new (APPROVED, in the feed), ` +
        `${result.updated} updated, ${result.skipped.length} skipped.`,
    );
    for (const title of result.createdTitles) log(`  new: ${title}`);
    for (const skip of result.skipped) log(`  skipped ${skip.externalId}: ${skip.reason}`);
    if (response.data.length === 0) log("The feed was empty. Nothing to import; check the calendar if this keeps happening.");
    return EXIT.ok;
  } finally {
    await prisma.$disconnect();
  }
}

initMonitoring();
let code: number;
try {
  code = await main();
} catch (error) {
  code = error instanceof ExitError ? error.code : EXIT.failed;
  const detail = error instanceof Error ? (code === EXIT.failed ? (error.stack ?? error.message) : error.message) : String(error);
  // Prisma's connection errors can quote the URL; mask it as the server's 500 log does.
  console.error(`[import] Failed: ${scrubText(detail, secretsFromEnv())}`);
  // A calendar outage fixes itself; a broken import is worth an alert.
  if (code === EXIT.failed) reportJobError(error, "import:events");
}
await flushMonitoring();
process.exitCode = code;
