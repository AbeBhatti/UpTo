/**
 * Sends "starts within the hour" reminders for events people RSVP'd GOING to.
 * Safe to run as often as you like: each person is reminded once per event.
 *
 *   DATABASE_URL=... npm run notify:reminders -w backend
 *
 * Schedule it every 10 minutes (a Render Cron Job, like the importer). With a
 * 10-minute schedule, reminders arrive 50 to 60 minutes before the start.
 * Without VAPID_* variables it still writes the in-app notifications; it just
 * pushes nothing.
 */

import { PrismaClient } from "@prisma/client";
import type { NotificationsDb } from "./db.js";
import { createWebPushSender, vapidFromEnv } from "./push.js";
import { sendEventReminders } from "./reminders.js";

// The repo-root .env, as server.ts loads it, so this works locally too.
try {
  process.loadEnvFile(new URL("../../../../.env", import.meta.url));
} catch (error) {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT") throw error;
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL first.");
  const vapid = vapidFromEnv();
  if (!vapid) console.warn("VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not set: writing in-app notifications only, no push.");

  // One connection is plenty for a job, and keeps it inside Supabase's limit.
  const url = process.env.DATABASE_URL;
  const prisma = new PrismaClient({
    datasourceUrl: /[?&]connection_limit=/.test(url) ? url : `${url}${url.includes("?") ? "&" : "?"}connection_limit=1`,
  });
  try {
    const result = await sendEventReminders({
      db: prisma as unknown as NotificationsDb,
      now: () => new Date(),
      push: vapid ? createWebPushSender(vapid) : null,
    });
    console.log(
      `Reminders: ${result.reminded} people reminded, ${result.pushed} pushes sent, ` +
        `${result.pruned} dead subscriptions removed, ${result.failed} failed.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
