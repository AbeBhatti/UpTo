import { ROUTES } from "@upto/contracts";
import { Router, type Request, type Response } from "express";
import {
  listNotifications,
  markAllRead,
  pushKey,
  subscribe,
  unsubscribe,
  type NotificationsDeps,
  type Reply,
} from "../controllers/notifications.controller.js";

/**
 * Express adapter for /notifications/* (WO-14). Session handling is injected
 * through `currentUserId`, as for events and chat.
 */
export interface NotificationsRouteDeps extends NotificationsDeps {
  currentUserId: (request: Request) => string | null;
}

const pathOf = (route: string) => route.slice(route.indexOf(" ") + 1);

function send<T>(response: Response, reply: Reply<T>): void {
  response.status(reply.status).json(reply.body);
}

export function notificationsRouter(deps: NotificationsRouteDeps): Router {
  const router = Router();

  router.get(pathOf(ROUTES.listNotifications), async (request, response) => {
    send(response, await listNotifications(deps, deps.currentUserId(request)));
  });

  router.post(pathOf(ROUTES.markNotificationsRead), async (request, response) => {
    send(response, await markAllRead(deps, deps.currentUserId(request), request.body));
  });

  router.get(pathOf(ROUTES.pushKey), (_request, response) => {
    send(response, pushKey(deps));
  });

  router.post(pathOf(ROUTES.pushSubscribe), async (request, response) => {
    send(response, await subscribe(deps, deps.currentUserId(request), request.body));
  });

  router.post(pathOf(ROUTES.pushUnsubscribe), async (request, response) => {
    send(response, await unsubscribe(deps, deps.currentUserId(request), request.body));
  });

  return router;
}
