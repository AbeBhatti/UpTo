import path from 'node:path';
import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs/config';

// The repo has one .env, at its root (README: `cp .env.example .env`), but Next
// only reads .env files from web/. Load the root one here so
// NEXT_PUBLIC_API_URL and NEXT_PUBLIC_USE_FIXTURES reach the web app.
// Anything already set in the environment wins over the file.
try {
  process.loadEnvFile(path.resolve(__dirname, '..', '.env'));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

const apiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '');

const nextConfig: NextConfig = {
  transpilePackages: ['@upto/contracts', '@upto/fixtures'],
  // The browser calls the API through /api on this host (lib/dataSource.ts),
  // so the session cookie is first-party wherever the API is deployed.
  async rewrites() {
    return apiUrl ? [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }] : [];
  },
};

// Sentry (WO-8) runs from instrumentation*.ts with or without this. The wrapper
// only uploads source maps so browser stack traces are readable, which needs
// SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT at build time; without them
// the build is left exactly as it was.
export default process.env.SENTRY_AUTH_TOKEN
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      silent: !process.env.CI,
    })
  : nextConfig;
