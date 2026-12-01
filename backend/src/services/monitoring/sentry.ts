import * as Sentry from "@sentry/node";

/**
 * Error monitoring (WO-8), alongside the stdout logging in app.ts, not
 * instead of it.
 *
 * Off unless SENTRY_DSN is set, so nobody needs a Sentry account to work
 * locally: initMonitoring() returns false and reportServerError() does
 * nothing.
 *
 * Nothing secret leaves the process. Every event is walked before it is sent
 * and any database URL has its password masked, the same way app.ts masks
 * its log line; the raw values of the secret env vars below (and a database
 * URL's password on its own) are replaced wherever they appear; cookie and
 * authorization headers, request bodies and query strings are dropped.
 */

/** Env vars whose values must never reach Sentry, wherever they turn up in an event. */
export const SECRET_ENV_VARS = [
  "DATABASE_URL",
  "DIRECT_URL",
  "SESSION_SECRET",
  "EMAIL_APP_PASSWORD",
  "VAPID_PRIVATE_KEY",
  "GEMINI_API_KEY",
];

const DROPPED_KEYS = new Set(["cookie", "cookies", "authorization", "set-cookie"]);
const MASK = "***";

/** The literal secrets to mask, longest first so a URL is masked before its password. */
export function secretsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const secrets = new Set<string>();
  for (const name of SECRET_ENV_VARS) {
    const value = env[name];
    if (!value) continue;
    secrets.add(value);
    try {
      const password = new URL(value).password;
      if (password) {
        secrets.add(password);
        secrets.add(decodeURIComponent(password));
      }
    } catch {
      // Not a URL: the whole value is the secret.
    }
  }
  // Very short values would mask ordinary words; none of these are that short in practice.
  return [...secrets].filter((secret) => secret.length >= 6).sort((a, b) => b.length - a.length);
}

/** Masks database URL passwords and known secret values in one string. */
export function scrubText(text: string, secrets: string[]): string {
  let scrubbed = text.replace(/(postgres(?:ql)?:\/\/[^:/\s]+:)[^@\s]+@/gi, `$1${MASK}@`);
  for (const secret of secrets) scrubbed = scrubbed.split(secret).join(MASK);
  return scrubbed;
}

/** A deep copy of `value` with every string scrubbed and credential-bearing keys removed. */
export function scrubValue<T>(value: T, secrets: string[], depth = 0): T {
  if (typeof value === "string") return scrubText(value, secrets) as T;
  if (value === null || typeof value !== "object" || depth > 12) return value;
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, secrets, depth + 1)) as T;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (DROPPED_KEYS.has(key.toLowerCase())) continue;
    copy[key] = scrubValue(item, secrets, depth + 1);
  }
  return copy as T;
}

export interface MonitoringOptions {
  env?: NodeJS.ProcessEnv;
  /** Tests pass a transport that records envelopes instead of sending them. */
  transport?: Sentry.NodeOptions["transport"];
}

let enabled = false;

/** Starts Sentry when SENTRY_DSN is set. Returns whether it is on. Safe to call more than once. */
export function initMonitoring(options: MonitoringOptions = {}): boolean {
  const env = options.env ?? process.env;
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) {
    enabled = false;
    return false;
  }
  const secrets = secretsFromEnv(env);
  Sentry.init({
    dsn,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || "development",
    release: env.RENDER_GIT_COMMIT || undefined,
    // Errors only: performance tracing would spend the free tier's quota.
    tracesSampleRate: 0,
    // Collect the error and the route, not the student: no user fields,
    // cookies, bodies, query strings, local variables or query parameters.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { deny: ["cookie", "authorization"] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
    },
    transport: options.transport,
    beforeSend: (event) => {
      // Bodies carry passwords and codes; query strings can carry tokens.
      if (event.request) {
        delete event.request.data;
        delete event.request.query_string;
        delete event.request.cookies;
      }
      return scrubValue(event, secrets);
    },
    beforeBreadcrumb: (breadcrumb) => scrubValue(breadcrumb, secrets),
  });
  enabled = true;
  return true;
}

export function monitoringEnabled(): boolean {
  return enabled;
}

export interface RequestSummary {
  method: string;
  /** Path only; the query string is dropped in case it carries a token. */
  path: string;
  route?: string;
}

/** Sends one server error to Sentry, tagged with the request. A no-op when monitoring is off. */
export function reportServerError(error: unknown, request: RequestSummary): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    scope.setTag("method", request.method);
    if (request.route) scope.setTag("route", request.route);
    scope.setContext("request", { method: request.method, path: request.path, route: request.route ?? null });
    Sentry.captureException(error);
  });
}

/** Reports a failure outside a request (a CLI or scheduled job). A no-op when monitoring is off. */
export function reportJobError(error: unknown, job: string): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    scope.setTag("job", job);
    Sentry.captureException(error);
  });
}

/** Sends anything still queued. Call before the process exits. */
export async function flushMonitoring(timeoutMs = 2000): Promise<void> {
  if (enabled) await Sentry.flush(timeoutMs);
}
