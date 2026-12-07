# API specification

Base path: **`/api/v1`**. JSON only. This hand-written document is the API contract for now. A machine-readable OpenAPI document generated from the Zod schemas is deferred to a later phase (decision taken in Phase 2).

## Conventions

### Success envelope

```json
{
  "success": true,
  "data": { "...": "..." },
  "meta": { "page": 1, "limit": 20, "total": 57, "totalPages": 3 }
}
```

`meta` appears only on paginated or otherwise annotated responses.

### Error envelope

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "requestId": "8e0b1c1e-...",
    "details": [{ "path": "body.quantity", "message": "Too small: expected number to be >0" }]
  }
}
```

- `requestId` matches the `X-Request-Id` response header and the server logs. Quote it in bug reports.
- 5xx responses never include internal messages or stack traces.

### Error codes

| Code                     | HTTP | Meaning                                                    |
| ------------------------ | ---- | ---------------------------------------------------------- |
| `VALIDATION_ERROR`       | 400  | Body/query/params failed schema validation (`details`)     |
| `BAD_REQUEST`            | 400  | Malformed request (e.g. invalid JSON)                      |
| `UNAUTHORIZED`           | 401  | Missing/invalid credentials                                |
| `FORBIDDEN`              | 403  | Authenticated but not permitted                            |
| `NOT_FOUND`              | 404  | Unknown route or resource                                  |
| `CONFLICT`               | 409  | State conflict (duplicate, invalid transition)             |
| `PAYLOAD_TOO_LARGE`      | 413  | Body exceeds `REQUEST_BODY_LIMIT`                          |
| `UNSUPPORTED_MEDIA_TYPE` | 415  | Body is not `application/json`                             |
| `IDEMPOTENCY_CONFLICT`   | 422  | Idempotency-Key reused with a different payload (Phase 6)  |
| `RATE_LIMITED`           | 429  | Too many requests; see `RateLimit` / `Retry-After` headers |
| `INTERNAL_ERROR`         | 500  | Unexpected error (logged with the request id)              |
| `SERVICE_UNAVAILABLE`    | 503  | Dependency unavailable                                     |

### Headers

| Header                          | Direction | Notes                                                                                          |
| ------------------------------- | --------- | ---------------------------------------------------------------------------------------------- |
| `Authorization`                 | request   | `Bearer <access token>` on protected routes                                                    |
| `X-PayFlow-CSRF`                | request   | Must be `1` on `POST /auth/refresh` and `POST /auth/logout` (cookie-authenticated)             |
| `X-Request-Id`                  | both      | Optional on requests (8–128 chars of `[A-Za-z0-9._-]`); always present on responses            |
| `Idempotency-Key`               | request   | Required on money-moving POSTs from Phase 6 (8–128 chars of `[A-Za-z0-9_-]`, UUID recommended) |
| `RateLimit`, `RateLimit-Policy` | response  | IETF draft-8 rate-limit headers                                                                |

### Pagination

Query: `page` (≥1, default 1), `limit` (1–100, default 20). Schema: `paginationQuerySchema` in `src/utils/validation.ts`. Paginated responses carry `meta: { page, limit, total, totalPages }`.

## Authentication

| Token         | Where it travels                                                                                    | Lifetime                            |
| ------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Access token  | Response body (`accessToken`); sent back as `Authorization: Bearer <token>`. Keep it in memory.     | `ACCESS_TOKEN_TTL_SECONDS` (15 min) |
| Refresh token | `payflow_refresh` cookie: `HttpOnly`, `Path=/api/v1/auth`, `SameSite` from config, `Secure` in prod | `REFRESH_TOKEN_TTL_DAYS` (30 days)  |

- Browsers must call the API with `credentials: "include"` so the cookie is stored and sent.
- `POST /auth/refresh` and `POST /auth/logout` read the cookie and therefore require the header **`X-PayFlow-CSRF: 1`** (403 without it).
- Every refresh **rotates** the refresh token. Presenting an already-used refresh token more than 10 seconds after it was used revokes every session of that login (theft detection). Within 10 seconds (two tabs refreshing at once) the late request just gets 401.
- The user is loaded from the database on every authenticated request: suspension and role changes apply immediately. Password change/reset, "log out everywhere" and suspension also invalidate access tokens already issued.

### Roles and permissions

Routes check **permissions**; roles map to permissions in `src/config/constants.ts` (`ROLE_PERMISSIONS`).

| Permission          | CUSTOMER | SELLER | ADMIN | SUPER_ADMIN |
| ------------------- | :------: | :----: | :---: | :---------: |
| `sellers:apply`     |    ✓     |        |       |      ✓      |
| `users:read`        |          |        |   ✓   |      ✓      |
| `users:suspend`     |          |        |   ✓   |      ✓      |
| `users:change-role` |          |        |   ✓   |      ✓      |
| `sellers:read`      |          |        |   ✓   |      ✓      |
| `sellers:review`    |          |        |   ✓   |      ✓      |
| `admins:manage`     |          |        |       |      ✓      |
| `audit-logs:read`   |          |        |       |      ✓      |

Extra rules in the services: only a `SUPER_ADMIN` may change, suspend or create `ADMIN`/`SUPER_ADMIN` accounts; nobody may change their own role or suspend themselves; the `SELLER` role is only granted by approving a seller application. The first super admin is created with `npm run create-super-admin` (no API can create one).

### Rate limits

- Global: `RATE_LIMIT_MAX` requests per `RATE_LIMIT_WINDOW_MS` per IP.
- Auth (shared bucket across register, login, verify-email, resend-verification, forgot-password, reset-password, change-password): `AUTH_RATE_LIMIT_MAX` (20) per `AUTH_RATE_LIMIT_WINDOW_MS` (15 min) per IP.

## Implemented endpoints

### `GET /api/v1/health/live`

Liveness probe. Returns `200` whenever the process can serve requests. It never touches dependencies, and it is not rate-limited.

```json
{
  "success": true,
  "data": { "status": "ok", "uptimeSeconds": 42, "timestamp": "2026-12-05T16:00:00.000Z" }
}
```

### `GET /api/v1/health/ready`

Readiness probe. Runs every dependency check concurrently, each bounded by `HEALTH_CHECK_TIMEOUT_MS`.

- `200` when all checks are `up`; `503` when any is `down`, or while the instance is shutting down (`lifecycle` check).
- Uses the **success** envelope even with `503`, because the report itself is the payload. This is the only endpoint that does so.

```json
{
  "success": true,
  "data": {
    "status": "ready",
    "checks": {
      "mongodb": { "status": "up", "latencyMs": 4 },
      "redis": { "status": "up", "latencyMs": 2 },
      "lifecycle": { "status": "up", "latencyMs": 0 }
    },
    "timestamp": "2026-12-05T16:00:00.000Z"
  }
}
```

`mongodb` is `up` only if the node is a writable primary. `redis` is `up` when `PING` returns `PONG`.

### Public user shape (`User`)

```json
{
  "id": "6b1649d54fc2ad51b77130fe",
  "email": "asha@example.com",
  "name": "Asha",
  "role": "CUSTOMER",
  "status": "ACTIVE",
  "emailVerified": false,
  "createdAt": "2026-12-07T05:53:25.422Z"
}
```

### Auth response shape (`AuthSession`)

Returned by register, login, refresh and change-password, together with a new `Set-Cookie: payflow_refresh=...`. Sent with `Cache-Control: no-store`.

```json
{
  "success": true,
  "data": { "user": { "...": "User" }, "accessToken": "eyJhbGciOi...", "accessTokenExpiresIn": 900 }
}
```

## `/auth` endpoints

| Method & path                    | Auth                 | Body                                        | Success                                      | Errors                                                                                     |
| -------------------------------- | -------------------- | ------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `POST /auth/register`            | public, auth limit   | `{ email, password (8–128), name (1–100) }` | `201` AuthSession; verification email        | `400` validation, `409` email taken                                                        |
| `POST /auth/login`               | public, auth limit   | `{ email, password }`                       | `200` AuthSession                            | `401` "Invalid email or password" (same for unknown email), `403` suspended                |
| `POST /auth/refresh`             | cookie + CSRF header | none                                        | `200` AuthSession (rotated cookie)           | `401` missing/invalid/expired/reused token (cookie cleared), `403` missing CSRF header     |
| `POST /auth/logout`              | cookie + CSRF header | none                                        | `200 { loggedOut: true }`, cookie cleared    | `403` missing CSRF header. Always succeeds otherwise, even if the token is already invalid |
| `POST /auth/logout-all`          | Bearer               | none                                        | `200 { loggedOut: true }`                    | `401`                                                                                      |
| `GET /auth/me`                   | Bearer               |                                             | `200` User                                   | `401`, `403` suspended                                                                     |
| `POST /auth/verify-email`        | public, auth limit   | `{ token }` (from the email link)           | `200` User                                   | `400` "This link is invalid or has expired" (used, expired, or superseded)                 |
| `POST /auth/resend-verification` | Bearer, auth limit   | none                                        | `202 { sent: true }`                         | `409` already verified                                                                     |
| `POST /auth/forgot-password`     | public, auth limit   | `{ email }`                                 | `202 { message }`. Same for unknown emails   | `400` validation                                                                           |
| `POST /auth/reset-password`      | public, auth limit   | `{ token, password }`                       | `200 { passwordReset: true }`                | `400` invalid/expired link                                                                 |
| `POST /auth/change-password`     | Bearer, auth limit   | `{ currentPassword, newPassword }`          | `200` AuthSession (other devices logged out) | `400` wrong current password                                                               |

Email links: `${FRONTEND_URL}/verify-email?token=...` (valid 24 h) and `${FRONTEND_URL}/reset-password?token=...` (valid 30 min). Each link works once, and requesting a new one invalidates the previous one. A password reset logs the user out everywhere and also marks the email as verified.

## `/users` endpoints (admin)

All require `Authorization: Bearer`.

| Method & path                | Permission          | Input                                                                                                                        | Success                        | Errors                                                                                          |
| ---------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------- |
| `GET /users`                 | `users:read`        | query: `page`, `limit`, `role?`, `status?` (`ACTIVE`/`SUSPENDED`), `search?` (email or name, case-insensitive, literal text) | `200` User[] + pagination meta |                                                                                                 |
| `GET /users/:id`             | `users:read`        |                                                                                                                              | `200` User                     | `400` bad id, `404`                                                                             |
| `PATCH /users/:id/role`      | `users:change-role` | `{ role }`                                                                                                                   | `200` User                     | `400` SELLER role, `403` own role / admin roles without SUPER_ADMIN, `409` changed concurrently |
| `POST /users/:id/suspend`    | `users:suspend`     | `{ reason (3–500) }`                                                                                                         | `200` User                     | `403` self / admins without SUPER_ADMIN, `409` already suspended                                |
| `POST /users/:id/reactivate` | `users:suspend`     | none                                                                                                                         | `200` User                     | `403` admins without SUPER_ADMIN, `409` not suspended                                           |

## `/sellers` endpoints

All require `Authorization: Bearer`.

```json
{
  "id": "...",
  "userId": "...",
  "businessName": "Asha Crafts",
  "businessType": "INDIVIDUAL",
  "phone": "+919876543210",
  "country": "IN",
  "description": null,
  "status": "PENDING",
  "rejectionReason": null,
  "reviewedAt": null,
  "createdAt": "..."
}
```

| Method & path               | Permission       | Input                                                                                                                           | Success                              | Errors                                                            |
| --------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------- |
| `POST /sellers/apply`       | `sellers:apply`  | `{ businessName (2–120), businessType (INDIVIDUAL/PARTNERSHIP/COMPANY), phone (E.164), country (ISO-2), description? (≤1000) }` | `201` Seller                         | `403` email not verified, `409` already applied / not a customer  |
| `GET /sellers/me`           | any logged-in    |                                                                                                                                 | `200` Seller                         | `404` never applied                                               |
| `GET /sellers`              | `sellers:read`   | query: `page`, `limit`, `status?`                                                                                               | `200` Seller[] + meta (oldest first) |                                                                   |
| `GET /sellers/:id`          | `sellers:read`   |                                                                                                                                 | `200` Seller                         | `404`                                                             |
| `POST /sellers/:id/approve` | `sellers:review` | none                                                                                                                            | `200` Seller                         | `404`, `409` not pending / applicant no longer an active customer |
| `POST /sellers/:id/reject`  | `sellers:review` | `{ reason (3–500) }`                                                                                                            | `200` Seller                         | `404`, `409` not pending                                          |

Approval sets the seller to `APPROVED` and the user's role to `SELLER` in one transaction. A rejected applicant may apply again; the same profile goes back to `PENDING`.

## `/admin` endpoints

| Method & path           | Permission        | Input                                                      | Success                                                                                                        |
| ----------------------- | ----------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /admin/audit-logs` | `audit-logs:read` | query: `page`, `limit`, `actorId?`, `targetId?`, `action?` | `200 [{ id, actorId, action, targetType, targetId, metadata, ip, requestId, createdAt }]` + meta, newest first |

Audit actions recorded in Phase 2: `auth.register`, `auth.login`, `auth.login_failed`, `auth.refresh_token_reused`, `auth.logout_all`, `auth.email_verified`, `auth.password_reset`, `auth.password_changed`, `user.role_changed`, `user.suspended`, `user.reactivated`, `user.super_admin_bootstrap`, `seller.applied`, `seller.approved`, `seller.rejected`.

## Planned endpoint groups

`/stores`, `/products`, `/cart`, `/checkout`, `/orders`, `/payments`, `/payment-providers`, `/payment-routing`, `/refunds`, `/webhooks`, `/ledger`, `/commissions`, `/settlements`, `/reconciliation`, `/bookings`, `/entitlements`, `/notifications`, `/admin`, `/analytics`. Each group is documented here when its phase lands.
