import type { Express, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { ROUTES } from "@upto/contracts";

/**
 * Per-IP throttles on the routes that cost an email or guard a password.
 *
 * Generous on purpose: a whole dorm can share one campus IP, so these only
 * stop scripts, not students. The per-account hourly code cap in
 * services/verification is separate and still applies.
 *
 * Behind a proxy (Render, and the web app's /api proxy) set TRUST_PROXY to
 * the number of proxy hops so the client's IP is used, not the proxy's.
 */

const MINUTE = 60 * 1000;

interface Limit {
  route: string;
  windowMs: number;
  limit: number;
}

export const RATE_LIMITS: Limit[] = [
  { route: ROUTES.sendCode, windowMs: 15 * MINUTE, limit: 30 },
  { route: ROUTES.confirmCode, windowMs: 15 * MINUTE, limit: 60 },
  { route: ROUTES.signIn, windowMs: 15 * MINUTE, limit: 100 },
  { route: ROUTES.signUp, windowMs: 60 * MINUTE, limit: 20 },
  { route: ROUTES.forgotPassword, windowMs: 15 * MINUTE, limit: 10 },
  { route: ROUTES.resetPassword, windowMs: 15 * MINUTE, limit: 30 },
];

const tooMany: RequestHandler = (_request, response) => {
  response.status(429).json({
    ok: false,
    error: { code: "rate_limited", message: "Too many tries. Wait a few minutes and try again." },
  });
};

/** TRUST_PROXY: a hop count ("1", "2"), or unset for none. */
export function trustProxySetting(value = process.env.TRUST_PROXY): number | false {
  const hops = Number(value);
  return Number.isInteger(hops) && hops > 0 ? hops : false;
}

export function applyRateLimits(app: Express, limits: Limit[] = RATE_LIMITS): void {
  app.set("trust proxy", trustProxySetting());
  for (const { route, windowMs, limit } of limits) {
    const separator = route.indexOf(" ");
    const method = route.slice(0, separator).toLowerCase() as "post";
    const path = route.slice(separator + 1);
    app[method](
      path,
      rateLimit({
        windowMs,
        limit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        handler: tooMany,
        // Locally the web app's proxy adds X-Forwarded-For while TRUST_PROXY
        // is unset; that is expected, not a misconfiguration to warn about.
        validate: { xForwardedForHeader: false },
      }),
    );
  }
}
