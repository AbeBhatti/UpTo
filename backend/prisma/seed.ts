/**
 * Development seed: makes Home and Discover look like the screenshots.
 *
 * It imports fixtures/events.ts rather than copying it, so the database and
 * the fixtures Home was built against cannot drift apart. It writes:
 *
 *   - the 12 fixture events: 3 Right Now, 2 Later today, 6 This week, and the
 *     PENDING potluck for the admin queue, with their two sources
 *   - the real UpTo events in fixtures/upto-events.ts, at their REAL times
 *     (never shifted, see Times below), with their flyer paths and the
 *     calendar, Instagram and email sources they came from
 *   - the four fixture people; Abhi is a verified student, Edrick is the admin
 *   - two drops (one live, one expired) with their votes
 *   - the CSEN 174 study session Up-To, with its three-slot poll
 *   - the CSEN 174 Team chat room, with Abhi two messages behind
 *   - a drop-rules agreement at the CURRENT version for every seeded user.
 *     Posting a drop needs one (409 rules_outdated otherwise) and the app has
 *     no screen to agree yet, so without this no demo account could post.
 *     The gate itself stays in drops.controller.ts.
 *
 * Every denormalised count is BACKED BY REAL ROWS. goingCount is recomputed
 * from Attendance on every RSVP, so seeding "31 going" over one row would
 * collapse to 1 the first time anyone tapped. A pool of placeholder students
 * (seed01..seed30) supplies the attendances, votes and poll answers behind
 * the fixture numbers.
 *
 * Idempotent: every row is upserted on a stable id or unique key, so running
 * it twice changes nothing.
 *
 * Times: by DEFAULT every timestamp is shifted by (now - NOW), so Right Now,
 * Later today and This week are populated whenever you run it; clock times
 * shift with it. Set SEED_LITERAL=1 to keep the fixtures' own timestamps
 * instead, which reproduce the screenshots exactly but only at the fixture's
 * NOW (Sun 15 Nov 2026, 1:00 p.m. PT); any later, Home's sections are empty.
 * The shift is for the screenshot fixtures only. UPTO_EVENTS are real events
 * on real dates, so they are always written as they are: moving a 7:00 p.m.
 * concert to 3:12 a.m. would make the demo's real content untrue.
 *
 * Passwords: set SEED_PASSWORD to give Abhi, Edrick, Liz and Abe a password you
 * can sign in with. Without it they are created with no password.
 *
 *   DATABASE_URL=... SEED_PASSWORD=... npx tsx prisma/seed.ts
 */

import { PrismaClient } from "@prisma/client";
import type { CampusEvent } from "@upto/contracts";
import { ADMIN, DROPS, EVENTS, ME, NOW, PEOPLE, ROOMS, UPTO_EVENTS, UPTOS } from "@upto/fixtures";
import { hashSecret } from "../src/services/verification/hashing.js";
import { DROPS_RULES_VERSION } from "../src/validators/drops.validator.js";

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed with NODE_ENV=production.");
  process.exit(1);
}

const prisma = new PrismaClient();

const SHIFT_MS = process.env.SEED_LITERAL === "1" ? 0 : Date.now() - Date.parse(NOW);
const at = (iso: string) => new Date(Date.parse(iso) + SHIFT_MS);
const atOrNull = (iso: string | null) => (iso === null ? null : at(iso));
const MINUTE = 60 * 1000;

/** Feed URLs for the sources. The fixtures carry only id, type and label. */
const SOURCE_URLS: Record<string, string> = {
  src_livewhale: "https://www.scu.edu/events/",
  src_flyer: "upload://flyer",
  src_instagram: "https://www.instagram.com/",
  src_email: "upto://club-email",
};

type SourceType = "LIVEWHALE" | "FLYER" | "MANUAL" | "INSTAGRAM" | "EMAIL";

async function upsertSource(source: NonNullable<CampusEvent["source"]>): Promise<void> {
  const row = {
    id: source.id,
    type: source.type as SourceType,
    url: SOURCE_URLS[source.id] ?? "about:blank",
    label: source.label,
  };
  await prisma.eventSource.upsert({ where: { id: row.id }, create: row, update: row });
}

const POOL_SIZE = 30;
const pool = Array.from({ length: POOL_SIZE }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { id: `usr_seed${n}`, username: `seed${n}`, name: `Seed Student ${n}` };
});

async function seedUsers(): Promise<void> {
  const passwordHash = process.env.SEED_PASSWORD ? await hashSecret(process.env.SEED_PASSWORD) : null;
  const named = PEOPLE.map((person) => {
    const me = person.id === ME.id ? ME : person.id === ADMIN.id ? ADMIN : null;
    return {
      id: person.id,
      username: person.username,
      name: person.name,
      avatarSeed: person.avatarSeed,
      avatarUrl: person.avatarUrl,
      // ADMIN spreads ME in the fixtures, so it inherits ME's email; email is
      // unique, so only Abhi keeps it.
      email: person.id === ME.id ? ME.email : null,
      passwordHash,
      isVerifiedStudent: me?.isVerifiedStudent ?? false,
      campusEmail: me?.campusEmail ?? null,
      campusVerifiedAt: me?.isVerifiedStudent ? at(NOW) : null,
      classOf: me?.classOf ?? null,
      isAdmin: me?.isAdmin ?? false,
    };
  });
  for (const user of [...named, ...pool]) {
    await prisma.user.upsert({ where: { id: user.id }, create: user, update: user });
  }
}

async function seedRulesAgreements(): Promise<void> {
  for (const user of [...PEOPLE, ...pool]) {
    const agreement = { rulesVersion: DROPS_RULES_VERSION, agreedAt: at(NOW) };
    await prisma.dropRulesAgreement.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...agreement },
      update: agreement,
    });
  }
}

async function seedEvents(): Promise<void> {
  for (const event of EVENTS) {
    if (event.source) await upsertSource(event.source);

    const row = {
      id: event.id,
      title: event.title,
      description: event.description,
      startsAt: at(event.startsAt),
      endsAt: atOrNull(event.endsAt),
      location: event.location,
      lat: event.lat,
      lng: event.lng,
      organizer: event.organizer,
      category: event.category,
      goingCount: event.goingCount,
      reviewStatus: event.reviewStatus,
      signupUrl: event.signup.url,
      signupOpensAt: atOrNull(event.signup.opensAt),
      signupClosesAt: atOrNull(event.signup.closesAt),
      sourceId: event.source?.id ?? null,
    };
    await prisma.campusEvent.upsert({ where: { id: event.id }, create: row, update: row });

    // Abhi's own RSVP, then placeholder students up to the fixture's goingCount.
    const goers = event.myStatus === "GOING" ? [ME.id] : [];
    const needed = event.goingCount - goers.length;
    if (needed > POOL_SIZE) throw new Error(`${event.id} needs ${needed} placeholder students; raise POOL_SIZE`);
    goers.push(...pool.slice(0, needed).map((user) => user.id));
    if (event.myStatus && event.myStatus !== "GOING") {
      await attend(ME.id, event.id, event.myStatus);
    }
    for (const userId of goers) await attend(userId, event.id, "GOING");
  }
}

/**
 * The real UpTo events, written exactly as exported: no time shift, and no
 * attendances, because every one of them has goingCount 0 (nobody in this
 * database has RSVP'd yet). imageUrl points at web/public/flyers/.
 */
async function seedUpToEvents(): Promise<void> {
  for (const event of UPTO_EVENTS) {
    if (event.source) await upsertSource(event.source);
    const date = (iso: string | null) => (iso === null ? null : new Date(iso));
    const row = {
      id: event.id,
      title: event.title,
      description: event.description,
      startsAt: new Date(event.startsAt),
      endsAt: date(event.endsAt),
      location: event.location,
      lat: event.lat,
      lng: event.lng,
      organizer: event.organizer,
      category: event.category,
      imageUrl: event.imageUrl ?? null,
      goingCount: event.goingCount,
      reviewStatus: event.reviewStatus,
      signupUrl: event.signup.url,
      signupOpensAt: date(event.signup.opensAt),
      signupClosesAt: date(event.signup.closesAt),
      sourceId: event.source?.id ?? null,
    };
    if (event.goingCount !== 0) throw new Error(`${event.id} has goingCount ${event.goingCount} but no attendances to back it`);
    await prisma.campusEvent.upsert({ where: { id: event.id }, create: row, update: row });
  }
}

async function attend(userId: string, campusEventId: string, status: "GOING" | "INTERESTED" | "NOT_GOING") {
  await prisma.attendance.upsert({
    where: { userId_campusEventId: { userId, campusEventId } },
    create: { userId, campusEventId, status },
    update: { status },
  });
}

async function seedDrops(): Promise<void> {
  for (const drop of DROPS) {
    const row = {
      id: drop.id,
      authorId: drop.author.id,
      category: drop.category,
      text: drop.text,
      lat: drop.lat,
      lng: drop.lng,
      expiresAt: at(drop.expiresAt),
      // The fixtures carry no creation time; an hour before expiry keeps the order sensible.
      createdAt: new Date(at(drop.expiresAt).getTime() - 60 * MINUTE),
    };
    await prisma.drop.upsert({ where: { id: drop.id }, create: row, update: row });

    // Abhi's vote first, then placeholder students for the remaining HERE and GONE counts.
    const votes: Array<{ userId: string; kind: "HERE" | "GONE" }> = [];
    if (drop.myVote) votes.push({ userId: ME.id, kind: drop.myVote });
    const voters = pool.filter((user) => user.id !== drop.author.id).map((user) => user.id);
    const remaining = (kind: "HERE" | "GONE", total: number) => total - votes.filter((vote) => vote.kind === kind).length;
    const here = remaining("HERE", drop.hereCount);
    const gone = remaining("GONE", drop.goneCount);
    voters.slice(0, here).forEach((userId) => votes.push({ userId, kind: "HERE" }));
    voters.slice(here, here + gone).forEach((userId) => votes.push({ userId, kind: "GONE" }));

    for (const vote of votes) {
      await prisma.dropVote.upsert({
        where: { dropId_userId: { dropId: drop.id, userId: vote.userId } },
        create: { dropId: drop.id, ...vote },
        update: { kind: vote.kind },
      });
    }
  }
}

async function seedUpTos(): Promise<void> {
  for (const upTo of UPTOS) {
    const row = {
      id: upTo.id,
      creatorId: upTo.creator.id,
      title: upTo.title,
      description: upTo.description,
      scheduledAt: at(upTo.scheduledAt),
      location: upTo.location,
      lat: upTo.lat,
      lng: upTo.lng,
      shareSlug: upTo.shareSlug,
      published: upTo.published,
      publishedAt: upTo.published ? at(NOW) : null,
    };
    await prisma.upTo.upsert({ where: { id: upTo.id }, create: row, update: row });

    for (const user of pool.slice(0, upTo.goingCount)) {
      await prisma.upToRsvp.upsert({
        where: { upToId_userId: { upToId: upTo.id, userId: user.id } },
        create: { upToId: upTo.id, userId: user.id, anonymous: false },
        update: {},
      });
    }

    if (upTo.poll) {
      const poll = { id: upTo.poll.id, upToId: upTo.id, question: upTo.poll.question };
      await prisma.poll.upsert({ where: { id: poll.id }, create: poll, update: poll });
      for (const slot of upTo.poll.slots) {
        const slotRow = { id: slot.id, pollId: poll.id, label: slot.label, order: slot.order };
        await prisma.pollSlot.upsert({ where: { id: slot.id }, create: slotRow, update: slotRow });
        for (const user of pool.slice(0, slot.availableCount)) {
          await prisma.pollResponse.upsert({
            where: { slotId_userId: { slotId: slot.id, userId: user.id } },
            create: { slotId: slot.id, userId: user.id, available: true },
            update: { available: true },
          });
        }
      }
    }
  }
}

async function seedRooms(): Promise<void> {
  for (const room of ROOMS) {
    const row = { id: room.id, type: room.type, name: room.name };
    await prisma.room.upsert({ where: { id: room.id }, create: row, update: row });

    const last = room.lastMessage;
    const lastAt = last ? at(last.createdAt) : at(NOW);
    // Abhi read the room just before the unread messages arrived.
    const readAt = new Date(lastAt.getTime() - (room.unreadCount + 1) * MINUTE);

    for (const member of room.members) {
      const lastReadAt = member.id === ME.id ? readAt : lastAt;
      await prisma.roomMember.upsert({
        where: { roomId_userId: { roomId: room.id, userId: member.id } },
        create: { roomId: room.id, userId: member.id, lastReadAt },
        update: { lastReadAt },
      });
    }

    // One message Abhi has read, then unreadCount messages from others ending
    // with the fixture's lastMessage.
    const others = room.members.filter((member) => member.id !== ME.id && member.id !== last?.sender.id);
    const messages = [
      { id: `${room.id}_read`, senderId: ME.id, content: "Seeded earlier message.", createdAt: new Date(readAt.getTime() - MINUTE) },
      ...Array.from({ length: Math.max(room.unreadCount - 1, 0) }, (_, i) => ({
        id: `${room.id}_unread_${i + 1}`,
        senderId: others[i % others.length]!.id,
        content: "Seeded unread message.",
        createdAt: new Date(readAt.getTime() + (i + 1) * (MINUTE / 2)),
      })),
      ...(last ? [{ id: last.id, senderId: last.sender.id, content: last.content, createdAt: lastAt }] : []),
    ];
    for (const message of messages) {
      const data = { ...message, roomId: room.id };
      await prisma.message.upsert({ where: { id: message.id }, create: data, update: data });
    }
  }
}

async function main(): Promise<void> {
  await seedUsers();
  await seedRulesAgreements();
  await seedEvents();
  await seedUpToEvents();
  await seedDrops();
  await seedUpTos();
  await seedRooms();
  const shifted = SHIFT_MS === 0 ? "at the fixture's times" : `shifted by ${Math.round(SHIFT_MS / MINUTE)} minutes`;
  console.log(`Seeded ${EVENTS.length} fixture events + ${UPTO_EVENTS.length} real UpTo events at their real times, ${DROPS.length} drops, ${UPTOS.length} Up-To, ${ROOMS.length} room, ${PEOPLE.length + POOL_SIZE} users, ${shifted}.`);
  if (!process.env.SEED_PASSWORD) console.log("SEED_PASSWORD was not set: seeded accounts have no password.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
