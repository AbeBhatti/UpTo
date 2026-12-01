import webpush from "web-push";
import type { PushSubscriptionRow } from "./db.js";

/**
 * Web Push (VAPID) delivery, behind an interface so the reminder job and its
 * tests never need real keys or a network.
 *
 * Keys: generate once with `npx web-push generate-vapid-keys`, then set
 * VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (a mailto: address the
 * push services can contact) on the backend. Without them, push is off: the
 * key endpoint returns null, the web app hides the toggle, and reminders still
 * land in the in-app list.
 */

export interface PushPayload {
  title: string;
  body: string | null;
  href: string | null;
  /** Same tag replaces an earlier notification rather than stacking. */
  tag: string;
}

/** "gone" means the push service no longer knows this subscription: delete it. */
export type PushResult = "sent" | "gone" | "failed";

export interface PushSender {
  send(subscription: Pick<PushSubscriptionRow, "endpoint" | "p256dh" | "auth">, payload: PushPayload): Promise<PushResult>;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function vapidFromEnv(env: NodeJS.ProcessEnv = process.env): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: env.VAPID_SUBJECT?.trim() || "mailto:upto-team@example.com" };
}

/**
 * How long the push service holds a message for an offline browser. A
 * "starts in an hour" reminder is useless once the event has started.
 */
const TTL_SECONDS = 60 * 60;

export function createWebPushSender(config: VapidConfig): PushSender {
  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  return {
    async send(subscription, payload) {
      try {
        await webpush.sendNotification(
          { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
          JSON.stringify(payload),
          { TTL: TTL_SECONDS },
        );
        return "sent";
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return "gone";
        // Never log the endpoint: it is a bearer capability for this browser.
        console.error(`[push] send failed${status ? ` (${status})` : ""}: ${(error as Error).message}`);
        return "failed";
      }
    },
  };
}
