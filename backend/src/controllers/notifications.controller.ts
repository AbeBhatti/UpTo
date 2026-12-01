import type { ApiResponse, ErrorCode, ListNotificationsResponse, Notification, PushKeyResponse } from "@upto/contracts";
import type { NotificationRow, NotificationsDb } from "../services/notifications/db.js";
import { markReadSchema, pushSubscribeSchema, pushUnsubscribeSchema } from "../validators/notifications.validator.js";

/**
 * In-app notifications and Web Push subscriptions (WO-14).
 *
 *   GET  /notifications                    the latest 50, newest first, plus the unread count
 *   POST /notifications/read               marks them all read
 *   GET  /notifications/push/key           the VAPID public key, or null when push is off
 *   POST /notifications/push/subscribe     this browser turns notifications on
 *   POST /notifications/push/unsubscribe   this browser turns them off
 *
 * Framework-free like the other controllers: { status, body } in, the route
 * file adapts it to Express.
 */

export interface NotificationsDeps {
  db: NotificationsDb;
  now: () => Date;
  /** VAPID_PUBLIC_KEY, or null when push is not configured. */
  vapidPublicKey: string | null;
}

export interface Reply<T> {
  status: number;
  body: ApiResponse<T>;
}

export const LIST_LIMIT = 50;

function fail<T>(status: number, code: ErrorCode, message: string, field?: string): Reply<T> {
  return { status, body: { ok: false, error: field ? { code, message, field } : { code, message } } };
}

const ok = <T>(data: T): Reply<T> => ({ status: 200, body: { ok: true, data } });

function firstIssue(error: { issues: ReadonlyArray<{ message: string; path: ReadonlyArray<PropertyKey> }> }) {
  const issue = error.issues[0];
  const field = issue?.path[0];
  return { message: issue?.message ?? "Invalid request", field: typeof field === "string" ? field : undefined };
}

const unauthorized = <T>() => fail<T>(401, "unauthorized", "Sign in first.");

export function toNotification(row: NotificationRow): Notification {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    href: row.href,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listNotifications(deps: NotificationsDeps, userId: string | null): Promise<Reply<ListNotificationsResponse>> {
  if (userId === null) return unauthorized();
  const [rows, unreadCount] = await Promise.all([
    deps.db.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: LIST_LIMIT }),
    deps.db.notification.count({ where: { userId, readAt: null } }),
  ]);
  return ok({ notifications: rows.map(toNotification), unreadCount });
}

export async function markAllRead(deps: NotificationsDeps, userId: string | null, body: unknown): Promise<Reply<null>> {
  if (userId === null) return unauthorized();
  const parsed = markReadSchema.safeParse(body ?? {});
  if (!parsed.success) return fail(400, "invalid_request", firstIssue(parsed.error).message);
  await deps.db.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: deps.now() } });
  return ok(null);
}

export function pushKey(deps: NotificationsDeps): Reply<PushKeyResponse> {
  return ok({ publicKey: deps.vapidPublicKey });
}

export async function subscribe(deps: NotificationsDeps, userId: string | null, body: unknown): Promise<Reply<null>> {
  if (userId === null) return unauthorized();
  if (deps.vapidPublicKey === null) return fail(400, "invalid_request", "Notifications aren't available yet.");
  const parsed = pushSubscribeSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return fail(400, "invalid_request", message, field);
  }
  const { endpoint, keys } = parsed.data;
  // Keyed on the endpoint: a browser that signs into another account moves
  // its subscription to that account instead of notifying both.
  await deps.db.pushSubscription.upsert({
    where: { endpoint },
    create: { userId, endpoint, p256dh: keys.p256dh, auth: keys.auth },
    update: { userId, p256dh: keys.p256dh, auth: keys.auth },
  });
  return ok(null);
}

export async function unsubscribe(deps: NotificationsDeps, userId: string | null, body: unknown): Promise<Reply<null>> {
  if (userId === null) return unauthorized();
  const parsed = pushUnsubscribeSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return fail(400, "invalid_request", message, field);
  }
  // Scoped to the caller: nobody can switch off someone else's browser.
  await deps.db.pushSubscription.deleteMany({ where: { endpoint: parsed.data.endpoint, userId } });
  return ok(null);
}
