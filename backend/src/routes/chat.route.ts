import { ROUTES, type ChatSocketToken } from "@upto/contracts";
import { signSocketToken } from "../controllers/auth.controller.js";
import type { PublishMessage } from "../services/chat/live.js";
import { Router, type Request, type Response } from "express";
import {
  addMembers,
  createRoom,
  listMessages,
  listRooms,
  muteRoom,
  renameRoom,
  reportMessage,
  sendMessage,
  type ChatDeps,
  type Reply,
} from "../controllers/chat.controller.js";

/**
 * Express adapter for /chat/*. Session handling is injected through
 * `currentUserId`. Sending a message also tells the room over the live socket
 * (services/chat/live.ts) when `publish` is set; it is read per request,
 * because the socket server only exists once the HTTP server does.
 */
export interface ChatRouteDeps extends ChatDeps {
  currentUserId: (request: Request) => string | null;
  publish?: PublishMessage;
}

const pathOf = (route: string) => route.slice(route.indexOf(" ") + 1);

function send<T>(response: Response, reply: Reply<T>): void {
  response.status(reply.status).json(reply.body);
}

const param = (request: Request, name: string) => String(request.params[name] ?? "");

export function chatRouter(deps: ChatRouteDeps): Router {
  const router = Router();

  // Every chat route needs a session.
  const signedIn = (request: Request, response: Response): string | null => {
    const userId = deps.currentUserId(request);
    if (userId === null) {
      response.status(401).json({ ok: false, error: { code: "unauthorized", message: "Sign in first." } });
    }
    return userId;
  };

  router.get(pathOf(ROUTES.listRooms), async (request, response) => {
    const userId = signedIn(request, response);
    if (userId) send(response, await listRooms(deps, userId));
  });

  router.post(pathOf(ROUTES.createRoom), async (request, response) => {
    const userId = signedIn(request, response);
    if (userId) send(response, await createRoom(deps, userId, request.body));
  });

  router.patch(pathOf(ROUTES.renameRoom), async (request, response) => {
    const userId = signedIn(request, response);
    if (userId) send(response, await renameRoom(deps, userId, param(request, "id"), request.body));
  });

  router.post(pathOf(ROUTES.addMembers), async (request, response) => {
    const userId = signedIn(request, response);
    if (userId) send(response, await addMembers(deps, userId, param(request, "id"), request.body));
  });

  router.get(pathOf(ROUTES.listMessages), async (request, response) => {
    const userId = signedIn(request, response);
    if (userId) send(response, await listMessages(deps, userId, param(request, "id"), { limit: request.query.limit }));
  });

  router.post(pathOf(ROUTES.sendMessage), async (request, response) => {
    const userId = signedIn(request, response);
    if (!userId) return;
    const reply = await sendMessage(deps, userId, param(request, "id"), request.body);
    send(response, reply);
    if (reply.body.ok && deps.publish) {
      // Saved either way; a failed push only means the others see it on refresh.
      deps.publish(reply.body.data).catch((error: unknown) => {
        console.error("Live chat publish failed:", error instanceof Error ? error.message : error);
      });
    }
  });

  router.get(pathOf(ROUTES.chatSocketToken), (request, response) => {
    const userId = signedIn(request, response);
    if (!userId) return;
    const data: ChatSocketToken = { token: signSocketToken(userId, deps.now()) };
    response.json({ ok: true, data });
  });

  router.post(pathOf(ROUTES.muteRoom), async (request, response) => {
    const userId = signedIn(request, response);
    if (userId) send(response, await muteRoom(deps, userId, param(request, "id"), request.body));
  });

  router.post(pathOf(ROUTES.reportMessage), async (request, response) => {
    const userId = signedIn(request, response);
    if (userId) send(response, await reportMessage(deps, userId, param(request, "id"), request.body));
  });

  return router;
}
