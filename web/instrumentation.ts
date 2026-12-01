import * as Sentry from '@sentry/nextjs';
import { sentryDsn, sentryOptions } from './lib/sentry';

// Server and edge errors (WO-8). A no-op without a DSN.
export function register() {
  const dsn = sentryDsn();
  if (!dsn) return;
  Sentry.init({ dsn, ...sentryOptions });
}

// Errors thrown while rendering a server component or route handler.
export const onRequestError = Sentry.captureRequestError;
