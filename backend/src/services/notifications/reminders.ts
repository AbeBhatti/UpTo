import { clockTime } from "../events/computed.js";
import type { NotificationsDb } from "./db.js";
import type { PushSender } from "./push.js";

/**
 * WO-14's one trigger: an event you RSVP'd GOING to starts within the hour.
 *
 * Run on a schedule (see cli.ts). Each run finds approved events starting in
 * (now, now + REMINDER_LEAD_MS] and, for every GOING attendee who has not been
 * reminded about that event yet, writes a Notification row (the in-app list)
 * and pushes it to each browser the user turned notifications on in.
 *
 * Idempotent: the Notification row is the record that a reminder went out, so
 * running the job twice, or every ten minutes, reminds each person once per
 * event. INTERESTED and NOT_GOING never get a reminder.
 */

export const REMINDER_KIND = "event_reminder";
export const REMINDER_LEAD_MS = 60 * 60 * 1000;

/** Where tapping the reminder lands: Discover with the event's detail open. */
export const eventHref = (eventId: string) => `/discover?event=${encodeURIComponent(eventId)}`;

export interface ReminderDeps {
  db: NotificationsDb;
  now: () => Date;
  /** Null when VAPID keys are not configured: reminders are in-app only. */
  push: PushSender | null;
}

export interface ReminderRunResult {
  /** Notification rows written (one per person per event). */
  reminded: number;
  /** Individual browser pushes accepted by a push service. */
  pushed: number;
  /** Subscriptions deleted because the push service said they are gone. */
  pruned: number;
  failed: number;
}

export async function sendEventReminders(deps: ReminderDeps): Promise<ReminderRunResult> {
  const now = deps.now();
  const horizon = new Date(now.getTime() + REMINDER_LEAD_MS);
  const result: ReminderRunResult = { reminded: 0, pushed: 0, pruned: 0, failed: 0 };

  const due = await deps.db.attendance.findMany({
    where: {
      status: "GOING",
      event: { reviewStatus: "APPROVED", startsAt: { gt: now, lte: horizon } },
    },
    select: { userId: true, event: { select: { id: true, title: true, location: true, startsAt: true } } },
  });

  for (const { userId, event } of due) {
    const href = eventHref(event.id);
    const already = await deps.db.notification.findFirst({ where: { userId, kind: REMINDER_KIND, href } });
    if (already !== null) continue;

    const title = `${event.title} starts soon`.slice(0, 200);
    const body = `${clockTime(event.startsAt)} · ${event.location}`.slice(0, 500);
    await deps.db.notification.create({ data: { userId, kind: REMINDER_KIND, title, body, href } });
    result.reminded += 1;

    if (deps.push === null) continue;
    const subscriptions = await deps.db.pushSubscription.findMany({ where: { userId } });
    for (const subscription of subscriptions) {
      const outcome = await deps.push.send(subscription, { title, body, href, tag: `event-${event.id}` });
      if (outcome === "sent") result.pushed += 1;
      else if (outcome === "failed") result.failed += 1;
      else {
        await deps.db.pushSubscription.deleteMany({ where: { id: subscription.id } });
        result.pruned += 1;
      }
    }
  }

  return result;
}
