import { createHmac, timingSafeEqual } from "node:crypto";
import type { ApiResponse, AuthResponse, ErrorCode } from "@upto/contracts";
import { z } from "zod";
import { passwordResetEmail, type SendEmail } from "../services/email/mailer.js";
import { isUniqueClash, type UserRow } from "../services/verification/db.js";
import { compareSecret, hashSecret } from "../services/verification/hashing.js";
import { toMe } from "../services/verification/users.js";
import { emailSchema, googleSignInSchema, passwordSchema, signInSchema, signUpSchema } from "../validators/auth.validator.js";
import { deleteAccountSchema, updateProfileSchema } from "../validators/profile.validator.js";

/**
 * Accounts: sign up, sign in, sessions, /auth/me, sign out.
 * Google sign-in is validated only; the OAuth flow is out of scope this week.
 *
 * Framework-free like the verification controller: each function returns
 * { status, body } and the route file adapts it to Express.
 */

type Filter = Record<string, unknown>;

export interface AuthDb {
  user: {
    findUnique(args: { where: { id: string } }): Promise<UserRow | null>;
    findFirst(args: { where: Filter }): Promise<UserRow | null>;
    create(args: { data: Filter }): Promise<UserRow>;
    update(args: { where: { id: string; passwordHash?: string | null }; data: Filter }): Promise<UserRow>;
    delete(args: { where: { id: string } }): Promise<UserRow>;
  };
  attendance: {
    findMany(args: { where: Filter; select: { campusEventId: true } }): Promise<Array<{ campusEventId: string }>>;
    count(args: { where: Filter }): Promise<number>;
  };
  campusEvent: {
    update(args: { where: { id: string }; data: { goingCount: number } }): Promise<unknown>;
  };
  $transaction<T>(fn: (tx: AuthDb) => Promise<T>): Promise<T>;
}

export interface AuthDeps {
  db: AuthDb;
  now: () => Date;
  /**
   * Runs before an account is deleted, for rows the cascade cannot reach: the
   * feed events of the user's Up-Tos (services/uptos/feed.ts) are keyed by
   * Up-To id, not by a foreign key, so they are removed here.
   */
  beforeDeleteAccount?: (userId: string) => Promise<void>;
}

export interface Reply<T> {
  status: number;
  body: ApiResponse<T>;
}

function fail<T>(status: number, code: ErrorCode, message: string, field?: string): Reply<T> {
  return { status, body: { ok: false, error: field ? { code, message, field } : { code, message } } };
}

function firstIssue(error: { issues: ReadonlyArray<{ message: string; path: ReadonlyArray<PropertyKey> }> }) {
  const issue = error.issues[0];
  const field = issue?.path[0];
  return { message: issue?.message ?? "Invalid request", field: typeof field === "string" ? field : undefined };
}

// ---------------------------------------------------------------------------
// Signed tokens: sessions, password resets and chat sockets.
//
// All three are stateless HMAC-signed payloads; there is no session table.
// `t` says what a token is for, so one kind can never be used as another
// (sessions carry no `t`).
//
// A session carries `pv`, a fingerprint of the account's password hash. A
// password reset changes the hash, so every session signed before it stops
// matching and is dropped by sessionGuard (routes/auth.route.ts). A reset
// token carries the same fingerprint, which is what makes it single-use.
// ---------------------------------------------------------------------------

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * A session signed without a fingerprint (the verification account switch,
 * which only knows the user id) lives this long. sessionGuard swaps it for a
 * full session on the next request.
 */
export const UNPINNED_SESSION_TTL_MS = 10 * 60 * 1000;
export const RESET_TTL_MS = 60 * 60 * 1000;
export const SOCKET_TOKEN_TTL_MS = 60 * 1000;

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET must be set in production");
  return "upto-dev-only-session-secret";
}

function sign(payload: string): string {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

interface TokenPayload {
  uid: string;
  exp: number;
  t?: "reset" | "socket";
  pv?: string;
}

function signToken(payload: TokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

/** The payload of a genuine, unexpired token, or null. */
function readToken(token: string | undefined, now: Date): TokenPayload | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    const { uid, exp, t, pv } = parsed;
    if (typeof uid !== "string" || typeof exp !== "number" || exp <= now.getTime()) return null;
    if (t !== undefined && t !== "reset" && t !== "socket") return null;
    if (pv !== undefined && typeof pv !== "string") return null;
    return { uid, exp, ...(t ? { t } : {}), ...(pv !== undefined ? { pv } : {}) };
  } catch {
    return null;
  }
}

/** A short fingerprint of the password hash; changes whenever the password does. */
export function passwordVersion(passwordHash: string | null): string {
  return createHmac("sha256", sessionSecret()).update(`pv:${passwordHash ?? ""}`).digest("base64url").slice(0, 16);
}

/**
 * A session token. With `pv` it lasts SESSION_TTL_MS; without one (the
 * caller doesn't know the password hash) only UNPINNED_SESSION_TTL_MS.
 */
export function signSession(userId: string, now: Date, pv?: string): string {
  return pv === undefined
    ? signToken({ uid: userId, exp: now.getTime() + UNPINNED_SESSION_TTL_MS })
    : signToken({ uid: userId, exp: now.getTime() + SESSION_TTL_MS, pv });
}

export interface SessionToken {
  uid: string;
  exp: number;
  pv?: string;
}

/** A genuine, unexpired session token's contents (never a reset or socket token). */
export function readSessionToken(token: string | undefined, now: Date): SessionToken | null {
  const payload = readToken(token, now);
  if (!payload || payload.t !== undefined) return null;
  return payload;
}

/** Returns the user id a session token names, or null if it is forged or expired. */
export function readSession(token: string | undefined, now: Date): string | null {
  return readSessionToken(token, now)?.uid ?? null;
}

export function signSocketToken(userId: string, now: Date): string {
  return signToken({ uid: userId, exp: now.getTime() + SOCKET_TOKEN_TTL_MS, t: "socket" });
}

/** The user id a chat socket token names, or null. */
export function readSocketToken(token: unknown, now: Date): string | null {
  if (typeof token !== "string") return null;
  const payload = readToken(token, now);
  return payload?.t === "socket" ? payload.uid : null;
}

// ---------------------------------------------------------------------------
// POST /auth/signup
// ---------------------------------------------------------------------------

export async function signUp(deps: AuthDeps, body: unknown): Promise<Reply<AuthResponse>> {
  const parsed = signUpSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return fail(400, "invalid_request", message, field);
  }
  const { username, name, email, phone, password, avatarSeed } = parsed.data;

  const taken = await deps.db.user.findFirst({
    where: {
      OR: [{ username }, ...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])],
    },
  });
  if (taken !== null) {
    if (taken.username === username) return fail(400, "invalid_request", "That username is taken", "username");
    if (email && taken.email === email) return fail(400, "invalid_request", "An account already uses that email", "email");
    return fail(400, "invalid_request", "An account already uses that phone number", "phone");
  }

  try {
    const user = await deps.db.user.create({
      data: {
        username,
        name,
        email: email ?? null,
        phone: phone ?? null,
        passwordHash: await hashSecret(password),
        avatarSeed: avatarSeed ?? null,
      },
    });
    return { status: 201, body: { ok: true, data: { user: toMe(user) } } };
  } catch (error) {
    // Two sign-ups racing for the same username / email / phone.
    if (isUniqueClash(error)) return fail(400, "invalid_request", "That username, email or phone is already taken");
    throw error;
  }
}

// ---------------------------------------------------------------------------
// POST /auth/signin
// ---------------------------------------------------------------------------

export async function signIn(deps: AuthDeps, body: unknown): Promise<Reply<AuthResponse>> {
  const parsed = signInSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return fail(400, "invalid_request", message, field);
  }
  const { identifier, password } = parsed.data;

  const user = await deps.db.user.findFirst({
    where: { OR: [{ username: identifier }, { email: identifier.toLowerCase() }, { phone: identifier }] },
  });
  // Same answer whether the account is missing or the password is wrong.
  if (user === null || user.passwordHash === null || !(await compareSecret(password, user.passwordHash))) {
    return fail(401, "unauthorized", "Wrong username or password");
  }
  return { status: 200, body: { ok: true, data: { user: toMe(user) } } };
}

// ---------------------------------------------------------------------------
// POST /auth/google — validator only
// ---------------------------------------------------------------------------

export async function googleSignIn(_deps: AuthDeps, body: unknown): Promise<Reply<AuthResponse>> {
  const parsed = googleSignInSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return fail(400, "invalid_request", message, field);
  }
  return fail(501, "server_error", "Google sign-in is not available yet");
}

// ---------------------------------------------------------------------------
// GET /auth/me and POST /auth/signout
// ---------------------------------------------------------------------------

export async function me(deps: AuthDeps, userId: string | null): Promise<Reply<AuthResponse>> {
  if (userId === null) return fail(401, "unauthorized", "Sign in first.");
  const user = await deps.db.user.findUnique({ where: { id: userId } });
  if (user === null) return fail(401, "unauthorized", "Sign in first.");
  return { status: 200, body: { ok: true, data: { user: toMe(user) } } };
}

export function signOut(): Reply<null> {
  return { status: 200, body: { ok: true, data: null } };
}

// ---------------------------------------------------------------------------
// POST /auth/forgot and POST /auth/reset
// ---------------------------------------------------------------------------

export interface PasswordResetDeps extends AuthDeps {
  sendEmail: SendEmail;
  /** The web app's origin; the emailed link opens its /reset-password page. */
  webOrigin: string;
}

const forgotSchema = z.object({ email: emailSchema }).strict();
const resetSchema = z
  .object({
    token: z.string("Reset link is missing its token").min(1, "Reset link is missing its token").max(2000, "Reset link is invalid"),
    password: passwordSchema,
  })
  .strict();

const FORGOT_OK: Reply<null> = { status: 200, body: { ok: true, data: null } };

export async function forgotPassword(deps: PasswordResetDeps, body: unknown): Promise<Reply<null>> {
  const parsed = forgotSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return fail(400, "invalid_request", message, field);
  }
  const { email } = parsed.data;
  const user = await deps.db.user.findFirst({ where: { OR: [{ email }, { campusEmail: email }] } });
  // Same answer either way: this must not reveal whether an account exists.
  if (user === null) return FORGOT_OK;

  const token = signToken({
    uid: user.id,
    exp: deps.now().getTime() + RESET_TTL_MS,
    t: "reset",
    pv: passwordVersion(user.passwordHash),
  });
  const link = `${deps.webOrigin.replace(/\/+$/, "")}/reset-password?token=${encodeURIComponent(token)}`;
  try {
    await deps.sendEmail(passwordResetEmail(email, link));
  } catch (error) {
    // Logged, but still 200: an error only for real accounts would reveal them.
    console.error(`Password reset email to ${email} failed:`, error instanceof Error ? error.message : error);
  }
  return FORGOT_OK;
}

export interface ResetResult {
  reply: Reply<AuthResponse>;
  /** The new password's fingerprint, for signing this device back in. */
  passwordVersion?: string;
}

export async function resetPassword(deps: PasswordResetDeps, body: unknown): Promise<ResetResult> {
  const parsed = resetSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return { reply: fail(400, "invalid_request", message, field) };
  }
  const deadLink = () => ({
    reply: fail<AuthResponse>(410, "expired", "That reset link has expired or was already used. Ask for a new one."),
  });

  const payload = readToken(parsed.data.token, deps.now());
  if (!payload || payload.t !== "reset" || payload.pv === undefined) return deadLink();
  const user = await deps.db.user.findUnique({ where: { id: payload.uid } });
  // A changed password (including by this same link) means a used link.
  if (user === null || passwordVersion(user.passwordHash) !== payload.pv) return deadLink();

  let updated: UserRow;
  try {
    // Only if the password is still the one the link was issued against, so
    // two tabs racing on one link can't both use it.
    updated = await deps.db.user.update({
      where: { id: user.id, passwordHash: user.passwordHash },
      data: { passwordHash: await hashSecret(parsed.data.password) },
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2025") return deadLink();
    throw error;
  }
  return {
    reply: { status: 200, body: { ok: true, data: { user: toMe(updated) } } },
    passwordVersion: passwordVersion(updated.passwordHash),
  };
}

// ---------------------------------------------------------------------------
// PATCH /auth/me — display name and avatar seed (WO-21)
//
// Username, email, phone and the verification fields are deliberately not
// editable here; the strict schema turns any of them into a 400.
// ---------------------------------------------------------------------------

export async function updateMe(deps: AuthDeps, userId: string | null, body: unknown): Promise<Reply<AuthResponse>> {
  if (userId === null) return fail(401, "unauthorized", "Sign in first.");
  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return fail(400, "invalid_request", message, field);
  }
  const existing = await deps.db.user.findUnique({ where: { id: userId } });
  if (existing === null) return fail(401, "unauthorized", "Sign in first.");

  const data: Filter = {};
  if (parsed.data.name !== undefined) data.name = parsed.data.name;
  if (parsed.data.avatarSeed !== undefined) data.avatarSeed = parsed.data.avatarSeed;
  const user = await deps.db.user.update({ where: { id: userId }, data });
  return { status: 200, body: { ok: true, data: { user: toMe(user) } } };
}

// ---------------------------------------------------------------------------
// POST /auth/delete — permanent account deletion (WO-16)
//
// Every table that points at User cascades (schema.prisma), so deleting the
// row removes RSVPs, Up-Tos, drops, votes, poll answers, chat memberships and
// messages, reports, notifications, push subscriptions and verification state.
//
// CampusEvent.goingCount is denormalised, and a cascade does not touch it, so
// the events this user was GOING to are recomputed in the same transaction.
// ---------------------------------------------------------------------------

export async function deleteAccount(deps: AuthDeps, userId: string | null, body: unknown): Promise<Reply<null>> {
  if (userId === null) return fail(401, "unauthorized", "Sign in first.");
  const parsed = deleteAccountSchema.safeParse(body);
  if (!parsed.success) {
    const { message, field } = firstIssue(parsed.error);
    return fail(400, "invalid_request", message, field);
  }
  const user = await deps.db.user.findUnique({ where: { id: userId } });
  if (user === null) return fail(401, "unauthorized", "Sign in first.");
  if (user.passwordHash === null || !(await compareSecret(parsed.data.password, user.passwordHash))) {
    return fail(401, "unauthorized", "That password isn't right.", "password");
  }

  await deps.beforeDeleteAccount?.(userId);
  await deps.db.$transaction(async (tx) => {
    const going = await tx.attendance.findMany({
      where: { userId, status: "GOING" },
      select: { campusEventId: true },
    });
    await tx.user.delete({ where: { id: userId } });
    for (const { campusEventId } of going) {
      const goingCount = await tx.attendance.count({ where: { campusEventId, status: "GOING" } });
      await tx.campusEvent.update({ where: { id: campusEventId }, data: { goingCount } });
    }
  });
  return { status: 200, body: { ok: true, data: null } };
}
