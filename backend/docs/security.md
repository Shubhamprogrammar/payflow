# Security

## Controls in place (Phase 1)

| Area                | Control                                                                                                                                      | Where                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Configuration       | All env vars validated with Zod at startup; invalid config aborts boot; error messages list keys, never values                               | `src/config/env.ts`                                                    |
| Secrets             | Only via environment variables; `.env*` git- and docker-ignored; `.env.example` contains no secrets                                          | repo root                                                              |
| Headers             | Helmet with `default-src 'none'` CSP, HSTS, `nosniff`, `frame-ancestors 'none'`, CORP same-site; `x-powered-by` disabled                     | `middlewares/security.ts`                                              |
| CORS                | Explicit origin allowlist (wildcard rejected by config), credentials allowed, limited methods/headers                                        | `middlewares/security.ts`                                              |
| Rate limiting       | Per-IP global limit, Redis-backed (shared across instances); `trust proxy` configurable so the real client IP is used behind a load balancer | `middlewares/rate-limit.ts`                                            |
| Body handling       | JSON only (415 otherwise), size limit (413), strict JSON parsing                                                                             | `app.ts`                                                               |
| Mass assignment     | `validated()` hands use cases the Zod-parsed output only; unknown keys are stripped                                                          | `middlewares/validate.ts`                                              |
| NoSQL injection     | Input validation + `sanitizeFilter` on the Mongoose connection                                                                               | `infrastructure/database/mongo.ts`                                     |
| Error responses     | Only `AppError` messages reach clients; unexpected errors become a generic 500 with a request id                                             | `middlewares/error-handler.ts`                                         |
| Logging             | Pino redacts auth headers, cookies, passwords, tokens, secrets, card fields; request logs carry path without query string                    | `infrastructure/observability/logger.ts`, `middlewares/http-logger.ts` |
| Error tracking      | Sentry v11 `dataCollection` locked down: no cookies, bodies, query params or user info; only three allow-listed headers                      | `src/instrument.ts`                                                    |
| Request correlation | Caller-supplied `X-Request-Id` accepted only if it matches a safe pattern                                                                    | `middlewares/request-context.ts`                                       |
| Container           | Non-root `node` user, production-only dependencies, `init` for signal handling, ports bound to `127.0.0.1` locally                           | `infrastructure/docker/backend.Dockerfile`, `docker-compose.yml`       |
| Web app             | `poweredByHeader: false`, `X-Frame-Options: DENY`, `nosniff`, restrictive `Permissions-Policy`                                               | `apps/frontend/next.config.ts`                                         |

### Rate limiter failure mode

If Redis is unavailable, the global limiter **fails open** (`passOnStoreError: true`). Failing closed would turn a Redis outage into a full API outage. Credential and payment endpoints will get dedicated limiters in later phases, and those may fail closed.

## Planned controls

| Phase | Control                                                                                                                                                                                                                                        |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2     | Argon2id password hashing; short-lived JWT access tokens + rotating refresh tokens (httpOnly, `Secure`, `SameSite` cookies, reuse detection); RBAC + permission checks on every route; ownership checks; auth-specific rate limits; audit logs |
| 3     | Secure upload validation (type sniffing, size limits), private storage, signed expiring download URLs                                                                                                                                          |
| 5–7   | Server-side amount computation only; payment signature verification; raw-body HMAC webhook verification with constant-time comparison; idempotency keys                                                                                        |
| 10    | Dependency auditing in CI, security review, load testing                                                                                                                                                                                       |

## Never

- Trust amounts or payment success reported by the frontend.
- Log secrets, tokens, card data or full request bodies.
- Call external providers inside a database transaction.
- Treat a provider timeout as a payment failure.
