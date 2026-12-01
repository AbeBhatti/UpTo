import { sentryOptions } from './lib/sentry';

// Browser errors (WO-8). Without NEXT_PUBLIC_SENTRY_DSN nothing loads. With
// it, the SDK is fetched after the page starts rather than bundled into every
// page: it roughly doubles the shared JavaScript otherwise.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();
if (dsn) {
  void import('@sentry/nextjs').then((Sentry) => Sentry.init({ dsn, ...sentryOptions }));
}
