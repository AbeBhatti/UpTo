/**
 * Notification routes (WO-14). Shapes are exactly @upto/contracts.
 *   GET  /notifications                    → { notifications, unreadCount }
 *   POST /notifications/read               → null
 *   GET  /notifications/push/key           → { publicKey | null }
 *   POST /notifications/push/subscribe     → null
 *   POST /notifications/push/unsubscribe   → null
 */
import type {
  ListNotificationsResponse,
  PushKeyResponse,
  PushSubscribeRequest,
  PushUnsubscribeRequest,
} from "@upto/contracts";
import { call } from "../../create/_shared/api";

export const listNotifications = () => call<ListNotificationsResponse>("listNotifications");
export const markAllRead = () => call<null>("markNotificationsRead", { body: {} });
export const pushKey = () => call<PushKeyResponse>("pushKey");
export const pushSubscribe = (body: PushSubscribeRequest) => call<null>("pushSubscribe", { body });
export const pushUnsubscribe = (body: PushUnsubscribeRequest) => call<null>("pushUnsubscribe", { body });
