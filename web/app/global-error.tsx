'use client';

import { useEffect } from 'react';
import './globals.css';
import styles from './global-error.module.css';

/**
 * Catches an error that escaped every other boundary, reports it to Sentry
 * (a no-op without a DSN, WO-8) and offers a retry. It replaces the root
 * layout, so it renders its own <html> and <body>.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) void import('@sentry/nextjs').then((Sentry) => Sentry.captureException(error));
  }, [error]);

  return (
    <html lang="en">
      <body>
        <main className={styles.screen}>
          <h1 className={styles.title}>Something went wrong</h1>
          <p className={styles.body}>It has been reported. Try again in a moment.</p>
          <button type="button" className={styles.retry} onClick={reset}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
