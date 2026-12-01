/**
 * Browser side of Web Push (WO-14): the service worker, the permission prompt
 * and the PushSubscription. Every function is safe to call in any browser; an
 * unsupported one reports "unsupported" rather than throwing.
 *
 * The permission prompt only ever appears in response to the user pressing
 * "Turn on", never on page load.
 */
import type { PushSubscribeRequest } from "@upto/contracts";
import { pushKey, pushSubscribe, pushUnsubscribe } from "./notificationsApi";

export type PushState =
  | "unsupported" // no service workers / Push API (e.g. iOS Safari outside a home-screen app)
  | "unavailable" // the server has no VAPID keys configured
  | "denied" // the user blocked notifications for this site in the browser
  | "off"
  | "on";

const SW_PATH = "/sw.js";

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration(SW_PATH);
  if (existing) return existing;
  await navigator.serviceWorker.register(SW_PATH);
  return navigator.serviceWorker.ready;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration(SW_PATH);
  return reg ? reg.pushManager.getSubscription() : null;
}

/** VAPID keys are base64url; the Push API wants the raw bytes. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = `${base64url}${"=".repeat((4 - (base64url.length % 4)) % 4)}`.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Only what the server stores; toJSON() also carries expirationTime, which the strict schema rejects. */
function toRequest(subscription: PushSubscription): PushSubscribeRequest | null {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null;
  return { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } };
}

export async function readPushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  const key = await pushKey();
  if (!key.ok || key.data.publicKey === null) return "unavailable";
  if (Notification.permission === "denied") return "denied";
  return (await currentSubscription()) ? "on" : "off";
}

export type TurnOnResult = { ok: true } | { ok: false; state: PushState; message: string };

export async function turnOnPush(): Promise<TurnOnResult> {
  if (!pushSupported()) {
    return { ok: false, state: "unsupported", message: "This browser can't show notifications." };
  }
  const key = await pushKey();
  if (!key.ok) return { ok: false, state: "off", message: key.error.message };
  if (key.data.publicKey === null) {
    return { ok: false, state: "unavailable", message: "Notifications aren't available yet." };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return {
      ok: false,
      state: permission === "denied" ? "denied" : "off",
      message:
        permission === "denied"
          ? "Notifications are blocked for UpTo in your browser settings."
          : "Notifications stay off until you allow them.",
    };
  }

  try {
    const reg = await registration();
    const subscription =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key.data.publicKey) }));
    const body = toRequest(subscription);
    if (!body) return { ok: false, state: "off", message: "Your browser returned an incomplete subscription." };
    const res = await pushSubscribe(body);
    if (!res.ok) {
      await subscription.unsubscribe().catch(() => undefined);
      return { ok: false, state: "off", message: res.error.message };
    }
    return { ok: true };
  } catch {
    return { ok: false, state: "off", message: "Couldn't turn on notifications in this browser. Try again." };
  }
}

/**
 * Turns notifications off for this browser. `tellServer: false` is for when
 * the server side is already gone (account deleted).
 */
export async function turnOffPushInThisBrowser({ tellServer }: { tellServer: boolean }): Promise<void> {
  try {
    const subscription = await currentSubscription();
    if (!subscription) return;
    if (tellServer) await pushUnsubscribe({ endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  } catch {
    // Best effort: a failure here must never block signing out or deleting.
  }
}
