import cors from "cors";
import type { RequestHandler } from "express";
import helmet from "helmet";
import { HEADERS } from "../config/constants.js";
import { createAppError } from "../utils/errors.js";

/** Secure default headers. The API serves JSON only, so the CSP can be maximally strict. */
export const securityHeaders = (): RequestHandler =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: "same-site" },
  });

/**
 * CORS with an explicit allowlist. Requests without an Origin header (server-to-server,
 * curl, provider webhooks) are not subject to CORS and are allowed through; browser
 * requests from unlisted origins receive no CORS headers and are blocked by the browser.
 */
export const corsPolicy = (allowedOrigins: readonly string[]): RequestHandler =>
  cors({
    origin: [...allowedOrigins],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", HEADERS.IDEMPOTENCY_KEY, HEADERS.REQUEST_ID],
    exposedHeaders: [HEADERS.REQUEST_ID, "RateLimit", "RateLimit-Policy", "Retry-After"],
    maxAge: 600,
  });

const METHODS_WITH_BODY = new Set(["POST", "PUT", "PATCH"]);

/**
 * The JSON API rejects request bodies of any other media type with 415 rather than
 * silently ignoring them. Webhook routes (raw bodies) are mounted before this runs.
 */
export const requireJsonBody = (): RequestHandler => (req, _res, next) => {
  const hasBody = Number(req.get("content-length") ?? "0") > 0 || req.get("transfer-encoding");
  if (METHODS_WITH_BODY.has(req.method) && hasBody && !req.is("application/json")) {
    next(
      createAppError({
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "Request body must be application/json",
      }),
    );
    return;
  }
  next();
};
