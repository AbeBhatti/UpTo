/**
 * Shared Sentry settings for the browser, the Next server and the edge
 * runtime (WO-8). Off unless a DSN is set, so nobody needs a Sentry account
 * to work locally.
 *
 * NEXT_PUBLIC_SENTRY_DSN is inlined into the browser bundle at build time,
 * which is fine: a DSN only lets you send events, not read them. The server
 * may use SENTRY_DSN instead, so a deploy can point the two at different
 * projects.
 */

import type { BrowserOptions, ErrorEvent, EventHint } from '@sentry/nextjs';

export function sentryDsn(): string | undefined {
  const dsn = (process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN)?.trim();
  return dsn || undefined;
}

/** Masks the password in any database URL, matching the backend's log redaction. */
export function scrubText(text: string): string {
  return text.replace(/(postgres(?:ql)?:\/\/[^:/\s]+:)[^@\s]+@/gi, '$1***@');
}

function scrubValue<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return scrubText(value) as T;
  if (value === null || typeof value !== 'object' || depth > 12) return value;
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1)) as T;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (['cookie', 'cookies', 'authorization', 'set-cookie'].includes(key.toLowerCase())) continue;
    copy[key] = scrubValue(item, depth + 1);
  }
  return copy as T;
}

/** Drops bodies and query strings (passwords, codes, tokens) and masks database URLs. */
export function beforeSend(event: ErrorEvent, _hint: EventHint): ErrorEvent {
  if (event.request) {
    delete event.request.data;
    delete event.request.query_string;
    delete event.request.cookies;
  }
  return scrubValue(event);
}

export const sentryOptions: BrowserOptions = {
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
  // Errors only: performance tracing would spend the free tier's quota.
  tracesSampleRate: 0,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpBodies: [],
    urlQueryParams: false,
  },
  beforeSend,
};
