import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { CHAT_MESSAGE_EVENT, type Message } from "@upto/contracts";
import { readSocketToken } from "../../controllers/auth.controller.js";
import { ROOM_INCLUDE, type ChatDb } from "./db.js";

/**
 * Live chat: a socket.io server on the API's HTTP server.
 *
 * The browser fetches a one-minute token from GET /chat/socket-token (a
 * normal, cookie-authenticated request) and connects with it, so no cookie
 * has to cross from the web app's host to the API's. Each connection joins
 * `user:<id>`; a new message is emitted to every member's channel, so room
 * membership changes need no bookkeeping here.
 *
 * REST stays the source of truth: the socket only says "this arrived".
 */

/** Tells a room's members about a new message. */
export type PublishMessage = (message: Message) => Promise<void>;

const channelOf = (userId: string) => `user:${userId}`;

export function attachChatSocket(
  httpServer: HttpServer,
  options: { db: ChatDb; now: () => Date; origin: string },
): { publish: PublishMessage; close: () => Promise<void> } {
  const io = new Server(httpServer, {
    cors: { origin: options.origin },
    serveClient: false,
  });

  io.use((socket, next) => {
    const userId = readSocketToken((socket.handshake.auth as { token?: unknown } | undefined)?.token, options.now());
    if (userId === null) return next(new Error("unauthorized"));
    socket.data.userId = userId;
    next();
  });

  io.on("connection", (socket) => {
    void socket.join(channelOf(socket.data.userId as string));
  });

  const publish: PublishMessage = async (message) => {
    const room = await options.db.room.findUnique({ where: { id: message.roomId }, include: ROOM_INCLUDE });
    if (room === null) return;
    io.to(room.members.map((member) => channelOf(member.userId))).emit(CHAT_MESSAGE_EVENT, message);
  };

  return { publish, close: () => io.close() };
}
