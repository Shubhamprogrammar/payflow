import cors from "cors";
import type { RequestHandler } from "express";
import { rateLimit, type Store } from "express-rate-limit";
import helmet from "helmet";
import { HEADERS } from "../config/constants.js";
import { createAppError } from "../utils/errors.js";

// security headers. we only send json so the CSP can block everything.
export const securityHeaders = () =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: "same-site" },
  });

// only the frontend origins in CORS_ORIGINS can call the api from a browser
export const corsPolicy = (allowedOrigins: string[]) =>
  cors({
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      HEADERS.IDEMPOTENCY_KEY,
      HEADERS.REQUEST_ID,
      HEADERS.CSRF,
    ],
    exposedHeaders: [HEADERS.REQUEST_ID, "RateLimit", "RateLimit-Policy", "Retry-After"],
    maxAge: 600,
  });

// max `max` requests per IP in each `windowMs`.
// if redis is down we still let requests through, otherwise the whole api goes down.
export const rateLimiter = (windowMs: number, max: number, store?: Store): RequestHandler =>
  rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: true,
    ...(store ? { store } : {}),
    handler: (_req, _res, next) => {
      next(createAppError("RATE_LIMITED", "Too many requests, slow down"));
    },
  });

// POST/PUT/PATCH bodies must be json, anything else gets a 415
export const requireJson: RequestHandler = (req, _res, next) => {
  const hasBody = Number(req.get("content-length") ?? "0") > 0 || req.get("transfer-encoding");
  const methodWithBody = ["POST", "PUT", "PATCH"].includes(req.method);

  if (methodWithBody && hasBody && !req.is("application/json")) {
    next(createAppError("UNSUPPORTED_MEDIA_TYPE", "Request body must be application/json"));
    return;
  }
  next();
};
