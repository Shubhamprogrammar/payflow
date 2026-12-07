# Security

## Controls in place (Phase 1)

| Area                | Control                                                                                                                                      | Where                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Configuration       | All env vars validated with Zod at startup; invalid config aborts boot; error messages list keys, never values                               | `src/config/env.ts`                                     |
| Secrets             | Only via environment variables; `.env*` git- and docker-ignored; `.env.example` contains no secrets                                          | repo root                                               |
| Headers             | Helmet with `default-src 'none'` CSP, HSTS, `nosniff`, `frame-ancestors 'none'`, CORP same-site; `x-powered-by` disabled                     | `middlewares/security.middleware.ts`                    |
| CORS                | Explicit origin allowlist (wildcard rejected by config), credentials allowed, limited methods/headers                                        | `middlewares/security.middleware.ts`                    |
| Rate limiting       | Per-IP global limit, Redis-backed (shared across instances); `trust proxy` configurable so the real client IP is used behind a load balancer | `middlewares/security.middleware.ts`                    |
| Body handling       | JSON only (415 otherwise), size limit (413), strict JSON parsing                                                                             | `app.ts`                                                |
| Mass assignment     | `validateRequest()` returns the Zod-parsed output only; unknown keys are stripped                                                            | `utils/validation.ts`                                   |
| NoSQL injection     | Input validation + `mongoose.set("sanitizeFilter", true)`                                                                                    | `config/db.ts`                                          |
| Error responses     | Only `AppError` messages reach clients; unexpected errors become a generic 500 with a request id                                             | `middlewares/error.middleware.ts`                       |
| Logging             | Pino redacts auth headers, cookies, passwords, tokens, secrets, card fields; request logs carry path without query string                    | `config/logger.ts`, `middlewares/request.middleware.ts` |
| Request correlation | Caller-supplied `X-Request-Id` accepted only if it matches a safe pattern                                                                    | `middlewares/request.middleware.ts`                     |
| Container           | Non-root `node` user, production-only dependencies, `init` for signal handling, ports bound to `127.0.0.1` locally                           | `Dockerfile`, `docker-compose.yml`                      |
| Web app             | `poweredByHeader: false`, `X-Frame-Options: DENY`, `nosniff`, restrictive `Permissions-Policy`                                               | `apps/frontend/next.config.ts`                          |

### Rate limiter failure mode

If Redis is unavailable, the global limiter **fails open** (`passOnStoreError: true`). Failing closed would turn a Redis outage into a full API outage. Credential and payment endpoints will get dedicated limiters in later phases, and those may fail closed.

## Authentication and authorization (Phase 2)

| Area                       | Control                                                                                                                                                                                        | Where                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Password storage           | Argon2id (library defaults: 64 MiB, t=3, p=4), automatic re-hash on login if parameters change; 8–128 chars                                                                                    | `services/auth.service.ts`               |
| Login enumeration          | Same 401 message for unknown email and wrong password; an Argon2 verify runs against a dummy hash for unknown emails so timing matches; "suspended" is only revealed after a correct password  | `loginUser`                              |
| Reset enumeration          | `forgot-password` always returns the same 202; the email is sent without awaiting SMTP so response time does not depend on whether the account exists                                          | `requestPasswordReset`                   |
| Access tokens              | HS256 JWT (`jose`), 15 min, `iss`/`aud`/`exp`/`iat`/`jti` checked, algorithm pinned (`none` rejected), secret ≥32 chars validated at startup                                                   | `signAccessToken`, `verifyAccessToken`   |
| Live revocation            | User loaded on every request: suspended users and role changes take effect immediately; `tokensValidAfter` kills already-issued access tokens on password change/reset, logout-all, suspension | `authenticateAccessToken`                |
| Refresh tokens             | 256-bit random, stored as SHA-256 only, httpOnly cookie scoped to `/api/v1/auth`, `Secure` in production, configurable `SameSite`                                                              | `session.model.ts`, `auth.controller.ts` |
| Rotation + reuse detection | Each refresh atomically consumes the token; a used token presented again after a 10 s grace window revokes the whole login family and is audited                                               | `refreshSession`                         |
| CSRF                       | Cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`) require `X-PayFlow-CSRF: 1`; cross-site forms cannot set it and cross-site fetches with it are blocked by the CORS allowlist  | `requireCsrfHeader`                      |
| Email links                | 256-bit one-time tokens, hashed at rest, TTL (24 h verify / 30 min reset), consumed atomically, superseded by newer links                                                                      | `auth-token.model.ts`                    |
| Brute force                | Separate Redis-backed per-IP limit (20 / 15 min by default) on credential and email endpoints                                                                                                  | `app.ts`, `routes/auth.routes.ts`        |
| RBAC                       | Permission checks (`requirePermission`) on every protected route; `ROLE_PERMISSIONS` is the single map; ownership/privilege rules (admins vs super admins, no self role change) in services    | `auth.middleware.ts`, `user.service.ts`  |
| Privilege bootstrap        | Sign-up always creates `CUSTOMER`; `SUPER_ADMIN` only via the server-side `create-super-admin` script; `SELLER` only via approval                                                              | `scripts/create-super-admin.ts`          |
| Mass assignment            | Zod schemas strip unknown fields (e.g. `role` on register; tested)                                                                                                                             | `*.service.ts` schemas                   |
| Audit trail                | Security-relevant actions appended to `auditLogs` (append-only via model hooks), inside the same transaction as the change                                                                     | `audit.service.ts`                       |
| Log redaction              | Added `tokenHash`, `currentPassword`, `newPassword`, `pass`. Verified no passwords appear in server logs during a smoke test                                                                   | `config/logger.ts`                       |

### Known trade-offs

- **Refresh grace window (10 s).** Two tabs refreshing at the same moment would otherwise log the user out. An attacker replaying a stolen token within 10 s of its legitimate use gets a 401 but does not trigger family revocation.
- **Auth rate limiter fails open** like the global one (Redis down → no limiting) to avoid a full login outage. Revisit in Phase 10.
- **Register reveals existing emails** (409), as the brief's example does. Login and reset do not.
- **Access-token revocation has 1-second granularity** (`iat` is in seconds): a token issued in the same second as a logout-all stays valid until it expires.
- **Dev email fallback:** without `SMTP_HOST`, emails including their one-time links are written to the log. `loadConfig` refuses to start production without `SMTP_HOST`.
- **Cross-site deployment:** Vercel + Render are different sites, so production needs `REFRESH_COOKIE_SAME_SITE=none` + `Secure`. The CSRF header and CORS allowlist are what protect the cookie endpoints then.

## Marketplace (Phase 3)

| Area                  | Control                                                                                                                                                                                       | Where                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Upload type           | The real type is detected from the file's bytes (`file-type`); the file name and the client's `Content-Type` are ignored. Images: JPEG/PNG/WebP. Digital files: PDF/ZIP/EPUB/MP3/MP4/JPEG/PNG | `storage.service.ts` (`detectFileType`)     |
| Upload size           | multer memory storage with a hard byte limit (`UPLOAD_IMAGE_MAX_BYTES` 5 MB, `UPLOAD_FILE_MAX_BYTES` 10 MB), one file per request, `413` over the limit                                       | `upload.middleware.ts`                      |
| Upload order          | Upload routes check login, permission and ownership before the body is read, and are mounted before the JSON-only middleware                                                                  | `upload.routes.ts`, `app.ts`                |
| Private digital files | Stored as Cloudinary `raw` + `private`: no public URL exists. The storage id is never returned by the API                                                                                     | `storage.service.ts`, `toPublicProduct`     |
| Download links        | Signed locally, expire after `DOWNLOAD_URL_TTL_SECONDS` (300 s), `Cache-Control: no-store`. Phase 3 only gives them to the owning seller; buyers get them after payment (Phase 4+)            | `getDigitalDownloadUrl`                     |
| File names            | Paths, control characters and `<>:"/\|?*` removed before a name is stored or used in a download                                                                                               | `cleanFileName`                             |
| File integrity        | SHA-256 of every digital file stored with it                                                                                                                                                  | `uploadDigitalFile`                         |
| Ownership             | Every seller query filters by `ownerUserId`; another seller's store or product answers `404`, never `403`, so ids cannot be probed                                                            | `getOwnedStore`, product service            |
| Seller standing       | Only `APPROVED` sellers can manage stores/products; suspending a seller or store hides everything in one transaction                                                                          | `getApprovedSeller`, `syncSellerVisibility` |
| Server-side prices    | The cart stores no prices; every read re-prices from the database. Client-sent prices are ignored (tested). Sellers cannot buy from their own store                                           | `cart.service.ts`                           |
| Stock races           | Conditional atomic updates; stock never goes negative or below reserved (tested with concurrent requests)                                                                                     | `changeStock`                               |
| Moderation            | Admins can suspend stores/sellers and block products; a blocked product cannot be republished by the seller; all moderation is audited                                                        | `store.service.ts`, `moderateProduct`       |
| Query injection       | `sanitizeFilter` on globally; text search uses `$text` (no user regex); operator-shaped query keys (`type[$ne]=`) are dropped by Zod (tested)                                                 | `db.ts`, `searchProducts`                   |
| Secret redaction      | `apiSecret` / `api_secret` added to log redaction                                                                                                                                             | `config/logger.ts`                          |

## Planned controls

| Phase | Control                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 ✅  | Done, see above                                                                                                                                         |
| 3 ✅  | Done, see above                                                                                                                                         |
| 5–7   | Server-side amount computation only; payment signature verification; raw-body HMAC webhook verification with constant-time comparison; idempotency keys |
| 10    | Dependency auditing in CI, security review, load testing                                                                                                |

## Never

- Trust amounts or payment success reported by the frontend.
- Log secrets, tokens, card data or full request bodies.
- Call external providers inside a database transaction.
- Treat a provider timeout as a payment failure.
