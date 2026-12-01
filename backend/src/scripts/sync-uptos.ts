/**
 * Lists every published Up-To in the event feed (services/uptos/feed.ts).
 * New Up-Tos are listed when they are posted; this catches the ones posted
 * before that existed. Idempotent: run it as often as you like.
 *
 * Up-Tos from before the place dropdown have free-text places and no pin.
 * When the text names exactly one campus place ("Benson" -> Benson Memorial
 * Center), that place's pin is filled in; anything ambiguous stays pinless.
 *
 *   npm run uptos:sync -w backend
 */
import { PrismaClient } from "@prisma/client";
import type { EventsDb } from "../services/events/db.js";
import { createUpToFeed, guessPlace, organizerFor, type FeedDb } from "../services/uptos/feed.js";

// The root .env, as migrate.ts reads it; a platform's own env vars win.
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch (error) {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT") throw error;
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL first.");
  const prisma = new PrismaClient();
  try {
    const feed = createUpToFeed(prisma as unknown as FeedDb & EventsDb);
    const upTos = await prisma.upTo.findMany({ where: { published: true }, include: { creator: true } });
    let pinned = 0;
    for (const upTo of upTos) {
      let row = upTo;
      const place = upTo.lat === null ? guessPlace(upTo.location) : undefined;
      if (place) {
        row = { ...upTo, ...(await prisma.upTo.update({ where: { id: upTo.id }, data: { lat: place.lat, lng: place.lng } })) };
        pinned += 1;
      }
      await feed.publish(row, organizerFor(upTo.creator.name, upTo.creator.username));
    }
    console.log(
      `[uptos:sync] ${upTos.length} published Up-To${upTos.length === 1 ? "" : "s"} listed in the feed` +
        (pinned ? `, ${pinned} given a map pin from the place name.` : "."),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
