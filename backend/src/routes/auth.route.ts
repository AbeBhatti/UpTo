import { ROUTES } from "@upto/contracts";
import { Router, type Request, type RequestHandler, type Response } from "express";
import {
  SESSION_TTL_MS,
  UNPINNED_SESSION_TTL_MS,
  forgotPassword,
  deleteAccount,
  googleSignIn,
  me,
  passwordVersion,
  readSession,
  readSessionToken,
  resetPassword,
  signIn,
  signOut,
  signSession,
  signUp,
  updateMe,
  type AuthDeps,
  type PasswordResetDeps,
  type Reply,
} from "../controllers/auth.controller.js";

/**
 * Express adapter for /auth/*. The session lives in an HttpOnly cookie.
 *
 * `currentUserId` and `startSession` are exported so the verification and
 * chat routers can be handed the same session handling at wiring time.
 */

export const SESSION_COOKIE = "upto_session";

const pathOf = (route: string) => route.slice(route.indexOf(" ") + 1);

function cookieValue(request: Request, name: string): string | undefined {
  const header = request.header("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/**
 * The cookie's attributes.
 *
 * The web app reaches the API through its own /api proxy (web/next.config.ts),
 * so in the browser the cookie belongs to the web app's host and SameSite=Lax
 * works in production too, Safari included. Only if the browser must call
 * the API on another site directly, set COOKIE_SAMESITE=none: that needs
 * HTTPS (Secure), and so can't be the local default.
 */
export function cookieAttributes(env: { NODE_ENV?: string; COOKIE_SAMESITE?: string } = process.env): string {
  if (env.COOKIE_SAMESITE?.toLowerCase() === "none") return "SameSite=None; Secure";
  return `SameSite=Lax${env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

function cookie(value: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; ${cookieAttributes()}; Max-Age=${maxAgeSeconds}`;
}

export function currentUserId(request: Request, now: Date = new Date()): string | null {
  return readSession(cookieValue(request, SESSION_COOKIE), now);
}

/**
 * Signs the user in on this response. Pass the password fingerprint when it
 * is known; without it the session is short-lived until sessionGuard pins it.
 */
export function startSession(response: Response, userId: string, now: Date = new Date(), pv?: string): void {
  const ttl = pv === undefined ? UNPINNED_SESSION_TTL_MS : SESSION_TTL_MS;
  response.append("Set-Cookie", cookie(signSession(userId, now, pv), Math.floor(ttl / 1000)));
}

export function endSession(response: Response): void {
  response.append("Set-Cookie", cookie("", 0));
}

function send<T>(response: Response, reply: Reply<T>): void {
  response.status(reply.status).json(reply.body);
}

// ---------------------------------------------------------------------------
// sessionGuard: drops sessions signed before the account's last password
// change. Mounted ahead of every router, so currentUserId (which is
// synchronous and never touches the database) only ever sees live sessions.
// ---------------------------------------------------------------------------

const VERSION_CACHE_MS = 15_000;
const versionCache = new Map<string, { pv: string | null; at: number }>();

/** Forget a cached fingerprint (after a reset, so this process notices at once). */
export function forgetPasswordVersion(userId: string): void {
  versionCache.delete(userId);
}

async function currentPasswordVersion(deps: AuthDeps, userId: string): Promise<string | null> {
  const cached = versionCache.get(userId);
  const now = Date.now();
  if (cached && now - cached.at < VERSION_CACHE_MS) return cached.pv;
  const user = await deps.db.user.findUnique({ where: { id: userId } });
  const pv = user === null ? null : passwordVersion(user.passwordHash);
  versionCache.set(userId, { pv, at: now });
  if (versionCache.size > 10_000) versionCache.clear();
  return pv;
}

function withoutSessionCookie(request: Request): void {
  const header = request.headers.cookie;
  if (!header) return;
  request.headers.cookie = header
    .split(";")
    .filter((part) => part.trim().split("=")[0] !== SESSION_COOKIE)
    .join(";");
}

export function sessionGuard(deps: AuthDeps): RequestHandler {
  return async (request, response, next) => {
    const now = deps.now();
    const session = readSessionToken(cookieValue(request, SESSION_COOKIE), now);
    if (session === null) return next(); // none, forged or expired: already signed out

    const unpinnedTooLong = session.pv === undefined && session.exp - now.getTime() > UNPINNED_SESSION_TTL_MS;
    const current = unpinnedTooLong ? null : await currentPasswordVersion(deps, session.uid);
    if (current === null || (session.pv !== undefined && session.pv !== current)) {
      // Deleted account, a password changed since, or a pre-fingerprint cookie.
      withoutSessionCookie(request);
      endSession(response);
      return next();
    }
    // A short session from the account switch: make it a full one.
    if (session.pv === undefined) startSession(response, session.uid, now, current);
    next();
  };
}

/** Signs in with the account's current password fingerprint. */
async function startPinnedSession(deps: AuthDeps, response: Response, userId: string): Promise<void> {
  const user = await deps.db.user.findUnique({ where: { id: userId } });
  startSession(response, userId, deps.now(), user === null ? undefined : passwordVersion(user.passwordHash));
}

export function authRouter(deps: PasswordResetDeps): Router {
  const router = Router();

  router.post(pathOf(ROUTES.signUp), async (request, response) => {
    const reply = await signUp(deps, request.body);
    if (reply.body.ok) await startPinnedSession(deps, response, reply.body.data.user.id);
    send(response, reply);
  });

  router.post(pathOf(ROUTES.signIn), async (request, response) => {
    const reply = await signIn(deps, request.body);
    if (reply.body.ok) await startPinnedSession(deps, response, reply.body.data.user.id);
    send(response, reply);
  });

  router.post(pathOf(ROUTES.forgotPassword), async (request, response) => {
    send(response, await forgotPassword(deps, request.body));
  });

  router.post(pathOf(ROUTES.resetPassword), async (request, response) => {
    const { reply, passwordVersion: pv } = await resetPassword(deps, request.body);
    if (reply.body.ok) {
      const userId = reply.body.data.user.id;
      forgetPasswordVersion(userId);
      // Every other session is now stale; this device is signed in afresh.
      startSession(response, userId, deps.now(), pv);
    }
    send(response, reply);
  });

  router.post(pathOf(ROUTES.googleSignIn), async (request, response) => {
    send(response, await googleSignIn(deps, request.body));
  });

  router.get(pathOf(ROUTES.me), async (request, response) => {
    send(response, await me(deps, currentUserId(request, deps.now())));
  });

  router.patch(pathOf(ROUTES.updateMe), async (request, response) => {
    send(response, await updateMe(deps, currentUserId(request, deps.now()), request.body));
  });

  router.post(pathOf(ROUTES.deleteAccount), async (request, response) => {
    const reply = await deleteAccount(deps, currentUserId(request, deps.now()), request.body);
    // The account is gone; so is the session that named it.
    if (reply.body.ok) endSession(response);
    send(response, reply);
  });

  router.post(pathOf(ROUTES.signOut), (_request, response) => {
    endSession(response);
    send(response, signOut());
  });

  return router;
}
