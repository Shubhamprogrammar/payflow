import type { RequestHandler } from "express";
import { rateLimit, type Store } from "express-rate-limit";
import { createAppError } from "../utils/errors.js";

export interface RateLimitOptions {
  readonly windowMs: number;
  readonly max: number;
  /** Omit only in tests: express-rate-limit then uses a per-process memory store. */
  readonly store?: Store;
}

/**
 * Global per-IP rate limit. Stricter, route-specific limiters (login, password reset,
 * payment creation) are layered on top in later phases.
 *
 * If the store (Redis) is unavailable the limiter fails OPEN: requests are served and
 * the store error is logged by the Redis client. Failing closed would turn a Redis
 * outage into a full API outage. Sensitive endpoints may opt to fail closed.
 */
export const globalRateLimiter = (options: RateLimitOptions): RequestHandler =>
  rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: true,
    ...(options.store ? { store: options.store } : {}),
    handler: (_req, _res, next) => {
      next(createAppError({ code: "RATE_LIMITED", message: "Too many requests, slow down" }));
    },
  });
