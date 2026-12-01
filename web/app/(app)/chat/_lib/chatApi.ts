/**
 * Chat routes (Abe's `controllers/chat.*`). REST, plus a live socket for new
 * messages (connectLive below); the 15-second refresh is the fallback.
 *   GET  /chat/rooms                 → Room[]
 *   GET  /chat/rooms/:id/messages    → Message[], oldest first; marks the room read
 *   POST /chat/rooms/:id/messages    → Message
 *   GET  /auth/me                    → { user: Me }  (to tell my messages apart)
 */
import { CHAT_MESSAGE_EVENT, type AuthResponse, type ChatSocketToken, type Me, type Message, type Room, type ApiResponse } from "@upto/contracts";
import { io } from "socket.io-client";
import { apiOrigin } from "@/lib/dataSource";
import { call, isMockApi } from "../../create/_shared/api";

/** Same limit as Abe's sendMessageSchema: trimmed, 1 to 4,000 characters. */
export const MESSAGE_MAX = 4000;

export const listRooms = () => call<Room[]>("listRooms");

export const listMessages = (roomId: string) => call<Message[]>("listMessages", { params: { id: roomId } });

export const sendMessage = (roomId: string, content: string) =>
  call<Message>("sendMessage", { params: { id: roomId }, body: { content } });

export async function currentUser(): Promise<ApiResponse<Me>> {
  const res = await call<AuthResponse>("me");
  return res.ok ? { ok: true, data: res.data.user } : res;
}

/**
 * Live messages over socket.io, straight to the API (NEXT_PUBLIC_API_URL).
 * Each (re)connect first fetches a one-minute token through the normal,
 * cookie-signed-in API, so no cookie has to reach the API's host.
 * Calls onStatus(true/false) as the connection comes and goes. Returns a
 * function that disconnects. Does nothing with fixtures.
 */
export function connectLive(onMessage: (message: Message) => void, onStatus: (live: boolean) => void): () => void {
  if (isMockApi) return () => undefined;
  let url: string;
  try {
    url = apiOrigin();
  } catch {
    return () => undefined;
  }
  const socket = io(url, {
    transports: ["websocket", "polling"],
    auth: (send) => {
      void call<ChatSocketToken>("chatSocketToken").then((res) => send(res.ok ? { token: res.data.token } : {}));
    },
  });
  socket.on(CHAT_MESSAGE_EVENT, onMessage);
  socket.on("connect", () => onStatus(true));
  socket.on("disconnect", () => onStatus(false));
  socket.on("connect_error", () => onStatus(false));
  return () => {
    socket.removeAllListeners();
    socket.disconnect();
  };
}
