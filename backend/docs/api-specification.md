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
| `IDEMPOTENCY_CONFLICT`   | 422  | Idempotency-Key reused with a different payload            |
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
| `Idempotent-Replayed`           | response  | `true` when the answer is a stored replay of an earlier request with the same key              |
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

| Permission                 | CUSTOMER | SELLER | ADMIN | SUPER_ADMIN |
| -------------------------- | :------: | :----: | :---: | :---------: |
| `sellers:apply`            |    ✓     |        |       |      ✓      |
| `users:read`               |          |        |   ✓   |      ✓      |
| `users:suspend`            |          |        |   ✓   |      ✓      |
| `users:change-role`        |          |        |   ✓   |      ✓      |
| `sellers:read`             |          |        |   ✓   |      ✓      |
| `sellers:review`           |          |        |   ✓   |      ✓      |
| `stores:manage-own`        |          |   ✓    |       |      ✓      |
| `products:manage-own`      |          |   ✓    |       |      ✓      |
| `catalog:moderate`         |          |        |   ✓   |      ✓      |
| `cart:use`                 |    ✓     |   ✓    |       |      ✓      |
| `checkout:use`             |    ✓     |   ✓    |       |      ✓      |
| `orders:read-own`          |    ✓     |   ✓    |       |      ✓      |
| `orders:sell`              |          |   ✓    |       |      ✓      |
| `coupons:manage-own`       |          |   ✓    |       |      ✓      |
| `orders:read-all`          |          |        |   ✓   |      ✓      |
| `commissions:manage`       |          |        |   ✓   |      ✓      |
| `payments:read-all`        |          |        |   ✓   |      ✓      |
| `payments:reconcile`       |          |        |   ✓   |      ✓      |
| `payment-providers:manage` |          |        |   ✓   |      ✓      |
| `refunds:request`          |    ✓     |   ✓    |       |      ✓      |
| `refunds:review`           |          |   ✓    |   ✓   |      ✓      |
| `refunds:manage`           |          |        |   ✓   |      ✓      |
| `webhooks:manage`          |          |        |   ✓   |      ✓      |
| `ledger:read`              |          |        |   ✓   |      ✓      |
| `ledger:adjust`            |          |        |       |      ✓      |
| `earnings:read-own`        |          |   ✓    |       |      ✓      |
| `settlements:read-own`     |          |   ✓    |       |      ✓      |
| `settlements:manage`       |          |        |   ✓   |      ✓      |
| `reconciliation:manage`    |          |        |   ✓   |      ✓      |
| `system:monitor`           |          |        |   ✓   |      ✓      |
| `bookings:read-own`        |    ✓     |   ✓    |       |      ✓      |
| `bookings:manage-own`      |          |   ✓    |       |      ✓      |
| `bookings:manage`          |          |        |   ✓   |      ✓      |
| `notifications:read-own`   |    ✓     |   ✓    |   ✓   |      ✓      |
| `analytics:read-own`       |          |   ✓    |       |      ✓      |
| `analytics:read-all`       |          |        |   ✓   |      ✓      |
| `admins:manage`            |          |        |       |      ✓      |
| `audit-logs:read`          |          |        |       |      ✓      |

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
- A `down` check shows only `status` and `latencyMs`. The reason (which may name internal hosts) is logged, never returned (Phase 10).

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

| `POST /sellers/:id/suspend` | `sellers:review` | `{ reason (3–500) }` | `200` Seller | `404`, `409` not approved |
| `POST /sellers/:id/reactivate` | `sellers:review` | none | `200` Seller | `404`, `409` not suspended |

Approval sets the seller to `APPROVED` and the user's role to `SELLER` in one transaction. A rejected applicant may apply again; the same profile goes back to `PENDING`. Suspending a seller hides all their stores and products from the public catalogue and locks them out of store/product management (their user role stays `SELLER`); reactivating restores visibility.

## `/admin` endpoints

| Method & path              | Permission        | Input                                                      | Success                                                                                                                                                                                                                                                                                       |
| -------------------------- | ----------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/audit-logs`    | `audit-logs:read` | query: `page`, `limit`, `actorId?`, `targetId?`, `action?` | `200 [{ id, actorId, action, targetType, targetId, metadata, ip, requestId, createdAt }]` + meta, newest first                                                                                                                                                                                |
| `GET /admin/system-status` | `system:monitor`  |                                                            | `200 { status: ok \| warn, checkedAt, checks: [{ name, status: ok \| warn, value, detail }], queues: [{ name, waiting, active, delayed, failed }], lastReconciliation: { id, from, to, finishedAt } \| null }` (Phase 10; the checks are listed in [deployment.md](deployment.md#monitoring)) |

Audit actions recorded in Phase 2: `auth.register`, `auth.login`, `auth.login_failed`, `auth.refresh_token_reused`, `auth.logout_all`, `auth.email_verified`, `auth.password_reset`, `auth.password_changed`, `user.role_changed`, `user.suspended`, `user.reactivated`, `user.super_admin_bootstrap`, `seller.applied`, `seller.approved`, `seller.rejected`.

## Marketplace (Phase 3)

Visibility rule used everywhere in the public catalogue: a product is listed only if `status = PUBLISHED`, its store is `ACTIVE` and its seller is `APPROVED`. Anything else answers `404` publicly. A seller touching another seller's store or product also gets `404` (ids are not confirmed to exist).

### `/stores`

Store (owner/admin view): `{ id, name, slug, description, logoUrl, supportEmail, city, country, createdAt, sellerId, status (ACTIVE | INACTIVE | SUSPENDED), suspendedReason, address { line1, line2, city, state, postalCode, country }, updatedAt }`. The public view omits `sellerId`, `status`, `suspendedReason`, `address`, `updatedAt`.

| Method & path                | Who                                  | Input                                                                                                                                                            | Success              | Errors                                                                                    |
| ---------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------- |
| `GET /stores/:slug`          | public                               |                                                                                                                                                                  | `200` public Store   | `404` closed/suspended/unknown                                                            |
| `GET /stores/mine`           | `stores:manage-own`                  |                                                                                                                                                                  | `200` Store[]        |                                                                                           |
| `POST /stores`               | `stores:manage-own`, approved seller | `{ name (2–80), slug? (3–60, lowercase-dashed, not reserved), description?, supportEmail, address { line1, line2?, city, state, postalCode, country (ISO-2) } }` | `201` Store          | `403` seller not approved, `409` slug taken / 5-store limit                               |
| `PATCH /stores/:id`          | owner                                | any of `name`, `description`, `supportEmail`, `address` (slug cannot change)                                                                                     | `200` Store          | `404`                                                                                     |
| `POST /stores/:id/open`      | owner                                |                                                                                                                                                                  | `200` Store          | `403` suspended by admin, `409` already open                                              |
| `POST /stores/:id/close`     | owner                                |                                                                                                                                                                  | `200` Store          | `403` suspended by admin, `409` already closed                                            |
| `POST /stores/:id/logo`      | owner                                | **multipart/form-data**, field `file` (JPEG/PNG/WebP, ≤ `UPLOAD_IMAGE_MAX_BYTES`)                                                                                | `200` Store          | `400` wrong real type, `413` too large, `415` not multipart, `503` storage not configured |
| `GET /stores`                | `catalog:moderate`                   | query: `page`, `limit`, `status?`                                                                                                                                | `200` Store[] + meta |                                                                                           |
| `POST /stores/:id/suspend`   | `catalog:moderate`                   | `{ reason }`                                                                                                                                                     | `200` Store          | `404`, `409` already suspended                                                            |
| `POST /stores/:id/reinstate` | `catalog:moderate`                   |                                                                                                                                                                  | `200` Store (ACTIVE) | `404`, `409` not suspended                                                                |

### `/products`

Three types share one shape: common fields `{ id, storeId, type (PHYSICAL | DIGITAL | SERVICE), title, slug, description, category, tags, images [{ id, url, width, height }], currency, pricePaise (lowest price), taxRateBps, createdAt }` plus one of:

- `physical`: `{ variants [{ sku, title, options [{ name, value }], pricePaise, compareAtPricePaise, available }], shipping { processingDays, chargePaise } }`
- `digital`: `{ pricePaise, compareAtPricePaise, fileName, fileType, fileBytes, downloadLimit, accessDays }`
- `service`: `{ pricePaise, compareAtPricePaise, location (ONLINE | IN_PERSON), timezone, weekly [{ day 0–6 (0 = Sunday), start "HH:MM", end "HH:MM" }], durationMinutes, bufferMinutes, capacity, bookingWindowDays, minNoticeMinutes, blockedDates ["YYYY-MM-DD"] }`

The owner view (`OwnerProduct`) adds `status`, `blockedReason`, `publishedAt`, `storeVisible`, `updatedAt`, variant `onHand` / `reserved` / `weightGrams`, full shipping, and `digital.file { fileName, mimeType, bytes, sha256, uploadedAt }`. The storage id of a digital file is never returned.

Categories: `electronics, fashion, home, books, beauty, sports, toys, grocery, health, art, music, software, courses, templates, consulting, fitness, repairs, other`.

**Public**

| Method & path                   | Input                                                                                                                                                                                                                                                                                              | Success                                                                                | Errors                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------- |
| `GET /products`                 | query: `q?` (full-text: title ×10, tags ×5, description), `type?`, `category?`, `storeId?`, `currency?`, `minPrice?`, `maxPrice?` (paise), `inStock?` (`true`), `sort?` (`relevance` (needs q) \| `newest` \| `price_asc` \| `price_desc`; default relevance with q, else newest), `page`, `limit` | `200` Product[] + meta                                                                 | `400` bad filters                 |
| `GET /products/:idOrSlug`       |                                                                                                                                                                                                                                                                                                    | `200` Product                                                                          | `404` not listed                  |
| `GET /products/:idOrSlug/slots` | query: `from?`, `to?` (ISO, default now → +7 days, max 31 days)                                                                                                                                                                                                                                    | `200 { timezone, durationMinutes, slots [{ start, end, capacity, remaining }] }` (UTC) | `400` range, not a service, `404` |

`remaining` is `capacity` minus places held by open checkouts or confirmed. Slots respect the seller's time zone and daylight saving, blocked dates, minimum notice and the booking window.

**Seller** (`products:manage-own`, approved seller, own products only)

| Method & path                                          | Input                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Success                                                        | Errors                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `GET /products/mine`                                   | query: `page`, `limit`, `storeId?`, `status?`, `type?`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `200` OwnerProduct[] + meta                                    |                                                                                                            |
| `GET /products/mine/:id`                               |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `200` OwnerProduct                                             | `404`                                                                                                      |
| `POST /products`                                       | common: `{ storeId, type, title (3–150), description?, category, tags? (≤10), currency? (INR), taxRateBps? (GST included in the price, 0–4000, default 0) }` + PHYSICAL `{ variants [{ sku, title, options?, pricePaise ≥1, compareAtPricePaise?, weightGrams?, stock }] (1–50, unique SKUs), shipping? }` / DIGITAL `{ pricePaise, compareAtPricePaise?, downloadLimit?, accessDays? }` / SERVICE `{ pricePaise, compareAtPricePaise?, location, availability { timezone (IANA), weekly (1–50, no overlaps), durationMinutes 5–480, bufferMinutes?, capacity?, bookingWindowDays?, minNoticeMinutes?, blockedDates? } }` | `201` OwnerProduct (DRAFT)                                     | `400` validation, `403` store suspended, `404` store not yours, `409` SKU used in another of your products |
| `PATCH /products/:id`                                  | any of `title`, `description`, `category`, `tags`, `taxRateBps`, and for the matching type `shipping`, `digital {…}`, `service {…, availability}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `200` OwnerProduct                                             | `400` block for the wrong type                                                                             |
| `POST /products/:id/publish`                           |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `200`                                                          | `409` not DRAFT, or not ready (`details` lists what is missing)                                            |
| `POST /products/:id/unpublish` / `archive` / `restore` |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `200`                                                          | `409` invalid move (e.g. product BLOCKED)                                                                  |
| `POST /products/:id/variants`                          | variant (as above)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `201` OwnerProduct                                             | `409` SKU exists / 50-variant limit                                                                        |
| `PATCH /products/:id/variants/:sku`                    | any of `title`, `options`, `pricePaise`, `compareAtPricePaise`, `weightGrams`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `200`                                                          | `404`                                                                                                      |
| `DELETE /products/:id/variants/:sku`                   |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `200`                                                          | `409` reserved stock or last variant                                                                       |
| `PATCH /products/:id/variants/:sku/stock`              | `{ mode: "set", quantity ≥0 }` or `{ mode: "adjust", quantity ≠0 }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `200`                                                          | `409` would go below zero / below reserved                                                                 |
| `POST /products/:id/images`                            | **multipart**, field `file` (JPEG/PNG/WebP), max 8 images                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `201`                                                          | `400`, `409` limit, `413`, `415`, `503`                                                                    |
| `DELETE /products/:id/images?imageId=`                 | `imageId` = `images[].id` from the product                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `200`                                                          | `404`                                                                                                      |
| `PUT /products/:id/file`                               | **multipart**, field `file`: PDF, ZIP, EPUB, MP3, MP4, JPEG, PNG (detected from bytes), ≤ `UPLOAD_FILE_MAX_BYTES`. Replaces the previous file                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `200`                                                          | `400` not digital / wrong real type, `413`, `415`, `503`                                                   |
| `GET /products/:id/file/download-url`                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `200 { url, fileName, expiresAt }` (`Cache-Control: no-store`) | `404` no file / not yours                                                                                  |

**Admin** (`catalog:moderate`): `POST /products/:id/block` `{ reason }` (any non-blocked status → BLOCKED, hidden everywhere, the seller cannot publish/restore/archive it) and `POST /products/:id/unblock` (→ DRAFT).

### `/cart` (`cart:use`: customers and sellers)

Every cart endpoint returns the whole cart, priced on the server from current product data:

```json
{
  "currency": "INR",
  "items": [
    {
      "id": "...",
      "productId": "...",
      "type": "PHYSICAL",
      "title": "Handmade Cotton Shirt",
      "storeId": "...",
      "imageUrl": null,
      "sku": "SHIRT-M",
      "variantTitle": "Medium",
      "slotStart": null,
      "slotEnd": null,
      "quantity": 2,
      "maxQuantity": 5,
      "unitPricePaise": 109900,
      "lineTotalPaise": 219800,
      "issue": null
    }
  ],
  "itemCount": 2,
  "subtotalPaise": 219800,
  "hasIssues": false
}
```

`issue` is `null`, `UNAVAILABLE` (unpublished, hidden, deleted variant, other currency), `INSUFFICIENT_STOCK` or `SLOT_UNAVAILABLE`. Lines with an issue are shown but excluded from `subtotalPaise`/`itemCount`. Taxes, shipping and commissions are calculated at checkout (Phase 4).

| Method & path                | Input                                                                                                                                                     | Errors                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /cart`                  |                                                                                                                                                           |                                                                                                                                                                 |
| `POST /cart/items`           | `{ productId, sku? (physical, required), slotStart? (service, ISO, must be a bookable slot), quantity? (1–10, default 1) }`. Any client price is ignored. | `400` missing sku/slot, `403` own product, `404` not listed, `409` other currency, duplicate download/booking, slot not bookable, not enough stock, line limits |
| `PATCH /cart/items/:itemId`  | `{ quantity (1–10) }` (digital/service: only 1)                                                                                                           | `400`, `404`, `409` stock                                                                                                                                       |
| `DELETE /cart/items/:itemId` |                                                                                                                                                           | `404`                                                                                                                                                           |
| `DELETE /cart`               |                                                                                                                                                           |                                                                                                                                                                 |

Limits: one currency per cart, 50 lines, 10 units per line. The same physical variant is merged into one line. Concurrent edits of one cart never overwrite each other: the loser gets `409` "try again".

## Checkout and orders (Phase 4)

Prices are **GST-inclusive**: the buyer pays the listed price, and each line is split into taxable value + tax using the product's `taxRateBps` (`taxable = round(net × 10000 / (10000 + rate))`, `tax = net − taxable`). Nothing in a request can set a price; any price field sent is ignored.

Per order (one per store in the cart):

- `itemsSubtotalPaise` = Σ unit price × quantity
- `discountPaise`: the store's coupon, applied to its items only (never shipping), shared across lines in proportion to their value
- `shippingPaise` = Σ flat `shipping.chargePaise` of physical lines
- `totalPaise` = items − discount + shipping (what the buyer pays)
- `taxPaise` = Σ line tax (already inside the total)
- seller/admin only: `commissionPaise` = Σ line `commissionBps` × taxable value (rounded half-up per line), and `sellerNetPaise` = total − GST − commission (what the seller is owed: the platform holds the GST and bears the gateway fee, Phase 8)

### `/checkout` (`checkout:use`)

Customer totals: `{ itemsSubtotalPaise, discountPaise, shippingPaise, taxPaise, totalPaise }`. Commission is never shown to buyers.

| Method & path               | Input                                                                                                                                        | Success                                                                                                     | Errors                                                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /checkout/preview`    | `{ couponCodes? (≤5, one per store) }`                                                                                                       | `200 { currency, requiresShippingAddress, orders [{ storeId, storeName, coupon, items, totals }], totals }` | `400` empty cart, unknown/expired/inactive coupon, coupon for a store not in the cart, minimum not met; `409` cart has issues (`details` lists the lines) |
| `POST /checkout`            | `{ couponCodes?, shippingAddress? { name, phone, line1, line2?, city, state, postalCode, country } }` (address required with physical items) | `201` Checkout                                                                                              | as preview, plus `400` missing address, `409` sold out / slot just booked / coupon fully used (nothing is held when this happens)                         |
| `GET /checkout/current`     |                                                                                                                                              | `200` Checkout or `null`                                                                                    |                                                                                                                                                           |
| `GET /checkout/:id`         |                                                                                                                                              | `200` Checkout                                                                                              | `404` not yours                                                                                                                                           |
| `POST /checkout/:id/cancel` |                                                                                                                                              | `200` Checkout (`CANCELLED`)                                                                                | `404`, `409` already closed                                                                                                                               |

`POST /checkout` accepts an optional `Idempotency-Key`: a retried request with the same key gets the first answer back instead of replacing the checkout.

Checkout: `{ id, status (PENDING_PAYMENT | PAID | EXPIRED | CANCELLED), currency, couponCodes, totals, expiresAt, createdAt, closedAt, paymentId, paidAt, orders: CustomerOrder[] }`.

Creating a checkout, in one transaction: cancels the user's previous open checkout (one open checkout per user), re-prices the cart from the database, holds stock (`available → reserved`), takes a place in each service slot, counts one use of each coupon, creates one order per store and the checkout. Everything is held until `expiresAt` (`CHECKOUT_TTL_MINUTES`, default 15); then, or on cancel, it is all given back exactly once. The cart is not emptied here: the bought lines leave the cart when the payment is captured. Reading a checkout after `expiresAt` shows it as `EXPIRED` even if the job has not run yet, unless a payment was started (then only the worker expires it, after asking the provider). While a payment is being captured the checkout cannot be cancelled or replaced (`409`).

### `/orders`

CustomerOrder: `{ id, orderNumber ("PF-" + 10 hex), checkoutId, storeId, storeName, status, currency, items [{ id, productId, type, title, sku, variantTitle, slotStart, slotEnd, quantity, unitPricePaise, discountPaise, lineTotalPaise, taxRateBps, taxPaise, shippingPaise }], coupon { code, discountPaise } | null, shippingAddress | null, totals, createdAt, closedAt, paidAt, refundedPaise, refundPendingPaise, refundedAt }`. SellerOrder (seller and admin) adds `sellerId`, `customerId`, per item `taxablePaise`, `commissionBps`, `commissionPaise`, and `totals.commissionPaise`, `totals.sellerNetPaise`. The items, prices, totals and address are a snapshot and never change.

| Method & path                                 | Who               | Query                                                              | Success                                                          | Errors                                                                                                                                |
| --------------------------------------------- | ----------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /orders/mine`                            | `orders:read-own` | `page`, `limit`, `status?`                                         | `200` CustomerOrder[] + meta                                     |                                                                                                                                       |
| `GET /orders/mine/:id`                        | `orders:read-own` |                                                                    | `200` CustomerOrder                                              | `404`                                                                                                                                 |
| `GET /orders/mine/:id/items/:itemId/download` | `orders:read-own` |                                                                    | `200 { url, fileName, expiresAt, downloadsUsed, downloadLimit }` | `404` not yours / not a digital item / file removed, `409` order not paid / fully refunded (access revoked) or download limit used up |
| `GET /orders/selling`                         | `orders:sell`     | `page`, `limit`, `status?`, `storeId?`                             | `200` SellerOrder[] + meta                                       | `403` no seller profile                                                                                                               |
| `GET /orders/selling/:id`                     | `orders:sell`     |                                                                    | `200` SellerOrder                                                | `404` not your store's                                                                                                                |
| `GET /orders`                                 | `orders:read-all` | `page`, `limit`, `status?`, `storeId?`, `sellerId?`, `customerId?` | `200` SellerOrder[] + meta                                       |                                                                                                                                       |
| `GET /orders/:id`                             | `orders:read-all` |                                                                    | `200` SellerOrder                                                | `404`                                                                                                                                 |

Order statuses: `PENDING_PAYMENT`, `PAID`, `EXPIRED`, `CANCELLED`, `PARTIALLY_REFUNDED`, `REFUNDED` (Phase 7; fulfilment statuses come later). A partly refunded order keeps its downloads. Each download link uses one of the item's downloads (the seller's `downloadLimit`, null = unlimited); the link itself expires after `DOWNLOAD_URL_TTL_SECONDS`.

### `/coupons` (`coupons:manage-own`, approved seller)

Coupon: `{ id, storeId, code, kind (PERCENT | FLAT), percentBps, maxDiscountPaise, amountPaise, currency, minOrderPaise, startsAt, expiresAt, usageLimit, used, active, createdAt }`. `used` counts uses held by open checkouts plus paid orders; a cancelled or expired checkout gives its use back.

| Method & path        | Input                                                                                                                                                                                                                                      | Success               | Errors                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | ---------------------------------------------- |
| `POST /coupons`      | `{ storeId, code (3–30, A–Z 0–9 - _, stored uppercase, unique marketplace-wide), currency? (INR), minOrderPaise?, startsAt?, expiresAt?, usageLimit? }` + PERCENT `{ percentBps 1–10000, maxDiscountPaise? }` or FLAT `{ amountPaise ≥1 }` | `201` Coupon          | `400`, `404` store not yours, `409` code taken |
| `GET /coupons/mine`  | query: `page`, `limit`, `storeId?`                                                                                                                                                                                                         | `200` Coupon[] + meta |                                                |
| `PATCH /coupons/:id` | any of `active`, `expiresAt`, `usageLimit` (null = unlimited), `minOrderPaise`. The discount itself cannot change                                                                                                                          | `200` Coupon          | `404`, `409` limit below uses already taken    |

Percent discounts round down. A coupon never discounts below zero or another store's items.

### `/commissions` (`commissions:manage`)

CommissionRule: `{ id, scope (GLOBAL | CATEGORY | SELLER), category, sellerId, rateBps (0–5000), active, note, createdBy, createdAt, updatedAt }`. The most specific active rule wins: SELLER > CATEGORY > GLOBAL > `DEFAULT_COMMISSION_BPS` (1000 = 10%). Orders store the rate they used, so later changes never affect existing orders.

| Method & path            | Input                                                                                                                           | Success                       | Errors                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| `GET /commissions`       | query: `page`, `limit`, `scope?`, `active?`                                                                                     | `200` CommissionRule[] + meta |                                                          |
| `POST /commissions`      | `{ scope: "GLOBAL", rateBps }` / `{ scope: "CATEGORY", category, rateBps }` / `{ scope: "SELLER", sellerId, rateBps }`, `note?` | `201`                         | `404` seller, `409` an active rule exists for the target |
| `PATCH /commissions/:id` | any of `rateBps`, `active`, `note`                                                                                              | `200`                         | `404`, `409` reactivating would make two active rules    |

All coupon and commission changes are audited.

## Idempotency (Phase 6)

`POST /payments`, `POST /payments/mine/:id/switch-provider`, `POST /refunds` and `POST /refunds/issue` **require** an `Idempotency-Key` header; `POST /checkout` accepts one. Keys belong to the signed-in user and an endpoint (`scope`), and are kept for `IDEMPOTENCY_TTL_HOURS` (default 24).

| Situation                                               | Answer                                                                       |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| First request with the key                              | runs normally                                                                |
| Same key, same body and path params, first one finished | the stored status and body, with `Idempotent-Replayed: true` (not run again) |
| Same key, first one still running                       | `409`, try again shortly                                                     |
| Same key, different body or params                      | `422 IDEMPOTENCY_CONFLICT`                                                   |
| Header missing (where required) or malformed            | `400 VALIDATION_ERROR`                                                       |

Only final answers are stored (any status below 500 except `409` and `429`). A `5xx`, `409` or `429` frees the key, so the client can retry with the **same** key and the operation really runs again. Reservation is atomic (unique index on `{ userId, scope, key }`); a request that dies while holding a key loses it after 60 s.

## Payments (Phases 5 and 6)

Razorpay and Stripe, behind one `PaymentProvider` interface (`services/providers/`). One **Payment** per checkout; each try the customer makes (a declined card, then UPI...) is a **PaymentAttempt**. A payment's provider is chosen when its first provider order is created (see Gateway routing). With no provider configured every `/payments` endpoint answers `503`.

Flow for the frontend:

1. `POST /payments { checkoutId, method?, country? }` with an `Idempotency-Key` → `providerCheckout { provider, key, orderId, clientSecret, amountPaise, currency, timeoutSeconds }`.
2. Open the provider's checkout:
   - **RAZORPAY**: Razorpay Checkout with `key`, `order_id = orderId`, `amount`, `currency`, `timeout = timeoutSeconds`. On success send `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature` to `POST /payments/mine/:id/verify` as `providerOrderId`, `providerPaymentId`, `signature`.
   - **STRIPE**: Stripe.js with the publishable `key` and `clientSecret` (confirm the PaymentIntent). On success send only `{ providerOrderId }` to verify; PayFlow asks Stripe what happened (Stripe has no browser signature).
3. If the answer is `AUTHORIZED` (the capture result was lost) or `503`, call `POST /payments/mine/:id/reconcile` or read `GET /checkout/:id` until it is `PAID`. After a failed try the customer may try again in the same window, or switch provider (below).

Payment: `{ id, checkoutId, provider, status, amountPaise, currency, providerOrderId, method, lastError { code, description } | null, authorizedAt, capturedAt, failedAt, cancelledAt, refundedPaise, refundedAt, createdAt }`. AdminPayment adds `userId`, `capturedProviderPaymentId`, `lastReconciledAt`, `providerOrders [{ provider, orderId, status (OPEN | ABANDONED), createdAt, abandonedAt }]`, `attempts [{ id, provider, providerPaymentId, providerOrderId, status, amountPaise, currency, method, errorCode, errorDescription, notCapturedReason, refundRequired, lastSyncedAt, createdAt }]`.

| Method & path                             | Who                  | Input                                                                                   | Success                                     | Errors                                                                                                                                                                                              |
| ----------------------------------------- | -------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /payments`                          | `checkout:use`       | `{ checkoutId, method? (CARD, UPI, NETBANKING, WALLET), country? }` + `Idempotency-Key` | `200 { payment, providerCheckout }`         | `400` under 1.00 / no key, `404` not yours, `409` paid / closed / under 60 s left / being prepared (retry), `422` key reused, `503` no provider fits (`details` says why) or provider not answering |
| `POST /payments/mine/:id/switch-provider` | `checkout:use`       | `{ method?, country? }` + `Idempotency-Key`                                             | `200 { payment, providerCheckout }`         | `404`, `409` old provider not answering / a try still in flight / just paid / not started, `422`, `503` no other provider fits                                                                      |
| `GET /payments/mine/:id`                  | `checkout:use`       |                                                                                         | `200` Payment                               | `404`                                                                                                                                                                                               |
| `POST /payments/mine/:id/verify`          | `checkout:use`       | `{ providerOrderId, providerPaymentId?, signature? }` (the last two together)           | `200` Payment (`CAPTURED` when all is well) | `400` bad signature / another order, `404`, `409` not captured because the checkout closed or the amount differs (not charged), or captured too late (will be refunded), `503`                      |
| `POST /payments/mine/:id/reconcile`       | `checkout:use`       |                                                                                         | `200` Payment                               | `404`, `503`                                                                                                                                                                                        |
| `GET /payments`                           | `payments:read-all`  | query: `page`, `limit`, `status?`, `userId?`, `checkoutId?`                             | `200` Payment[] + meta                      |                                                                                                                                                                                                     |
| `GET /payments/:id`                       | `payments:read-all`  |                                                                                         | `200` AdminPayment                          | `404`                                                                                                                                                                                               |
| `POST /payments/:id/reconcile`            | `payments:reconcile` |                                                                                         | `200` AdminPayment                          | `404`, `503`                                                                                                                                                                                        |

Statuses and allowed moves (`utils/payment-state.ts`; every move is a conditional update):

| From                    | To                                                                         |
| ----------------------- | -------------------------------------------------------------------------- |
| `CREATED`               | `PENDING`, `FAILED`, `CANCELLED`                                           |
| `PENDING`               | `AUTHORIZED`, `CAPTURED`, `FAILED`, `CANCELLED`                            |
| `FAILED`                | `PENDING`, `AUTHORIZED`, `CAPTURED`, `CANCELLED` (retry on the same order) |
| `AUTHORIZED`            | `CAPTURED`, `FAILED` (capture refused)                                     |
| `CAPTURED`              | `PARTIALLY_REFUNDED`, `REFUNDED` (Phase 7)                                 |
| `PARTIALLY_REFUNDED`    | `PARTIALLY_REFUNDED`, `REFUNDED`                                           |
| `CANCELLED`, `REFUNDED` | none                                                                       |

Rules: orders are created with **manual capture**; we capture only while the checkout still holds its stock (the checkout is locked to that try first). Only a captured payment marks the checkout and its orders `PAID`, confirms the holds, confirms bookings, creates download grants and removes the bought lines from the cart, all in one transaction. A provider timeout is never treated as a failure.

### Gateway routing

For a **new** provider order PayFlow picks the provider with the lowest `priority` that is configured (keys set), enabled, takes the currency, serves the country (an empty list = every country; defaults to the shipping country), offers the requested method, and is not marked down. Ties go by name. What each provider can do at all (capabilities) caps what an admin may allow:

| Provider | Currencies | Methods                       | Can close an order | Browser needs |
| -------- | ---------- | ----------------------------- | ------------------ | ------------- |
| RAZORPAY | INR        | CARD, UPI, NETBANKING, WALLET | no                 | order id      |
| STRIPE   | USD, INR   | CARD                          | yes                | client secret |

**Provider health (circuit breaker):** only "no answer" (timeout, network error, 5xx, 429) counts against a provider; a clear refusal (bad card, 4xx) does not. After `PROVIDER_FAILURE_THRESHOLD` such failures in a row the provider is `DOWN` for `PROVIDER_COOLDOWN_SECONDS`: no new orders are routed to it, but existing orders are still read, captured and reconciled there. Any successful call resets it. Status: `HEALTHY`, `DEGRADED` (failures below the threshold), `DOWN`.

**No unsafe fallback.** A payment that has no provider order yet is simply routed again on the next `POST /payments` (nothing can have been paid). Once an order exists, the payment moves only through `switch-provider`, which:

1. asks the old provider for every try on the old order; if it does not answer → `409` (a timeout may hide a payment);
2. settles those tries (a payment that went through is captured instead, `409 "just gone through"`); refuses while a try is still `CREATED` or `AUTHORIZED`;
3. closes the old order where the provider can (Stripe cancels the PaymentIntent; if that call fails → `409`);
4. routes again without the old provider and creates the new order;
5. swaps in one transaction, only if the payment still points at the old order: the old order becomes `ABANDONED`, an outbox event `payment.provider_switched` is written.

Money that still arrives on an abandoned order (Razorpay cannot close orders) is never captured (`notCapturedReason: ORDER_ABANDONED`; the authorisation lapses), and if the provider captured it by itself the try is flagged `refundRequired`. Reconcile checks every order of a payment, old ones included.

**Background recovery:** every 2 minutes a worker reconciles payments stuck in `AUTHORIZED` for over a minute (a capture whose answer was lost). Before a checkout expires its payment is reconciled, and the provider order is cancelled where possible so the bank releases any hold at once.

## `/payment-providers` (`payment-providers:manage`, Phase 6)

ProviderConfig: `{ provider, configured, mode (TEST | LIVE | null), enabled, priority, currencies, countries, methods, capabilities { currencies, methods, cancelOrder, clientSecret }, health { status, consecutiveFailures, lastFailureAt, lastSuccessAt, lastError, openedUntil }, updatedAt }`. Keys are never returned.

| Method & path                                    | Input                                                                               | Success                                                        | Errors                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /payment-providers`                         |                                                                                     | `200` ProviderConfig[] (routing order)                         |                                                                                       |
| `GET /payment-providers/routing-preview`         | query: `currency`, `country?`, `method?`                                            | `200 { chosen, eligible, skipped [{ name, reason }] }`         | `400`                                                                                 |
| `PATCH /payment-providers/:provider`             | `{ enabled?, priority? (0–1000), currencies?, countries? (ISO alpha-2), methods? }` | `200` ProviderConfig (audited `payment_provider.updated`)      | `400` nothing to update, unknown provider, currency/method the provider cannot handle |
| `POST /payment-providers/:provider/reset-health` |                                                                                     | `200` ProviderConfig (audited `payment_provider.health_reset`) | `400` unknown provider                                                                |

Skip reasons, checked in this order: `NOT_CONFIGURED`, `DISABLED`, `EXCLUDED`, `CURRENCY`, `COUNTRY`, `METHOD`, `UNHEALTHY`. Defaults: Razorpay priority 10, Stripe 20, everything the provider can do, every country.

## Refunds (Phase 7)

Details, rules and failure handling: [refund-engine.md](refund-engine.md).

Refund: `{ id, kind (ORDER | RECOVERY), orderId, paymentId, checkoutId, storeId, amountPaise, currency, reason, note, status, decisionNote, decidedAt, succeededAt, failedAt, createdAt, updatedAt }`. SellerRefund adds `customerId`, `commissionReversalPaise`, `taxReversalPaise`, `sellerAdjustmentPaise` (set on success; the three add up to the amount, see [ledger-design.md](ledger-design.md#the-refund-split)). AdminRefund adds `sellerId`, `attemptId`, `provider`, `providerPaymentId`, `providerRefundId`, `providerStatus`, `requestedBy`, `decidedBy`, `submitAttempts`, `lastSubmittedAt`, `lastSyncedAt`, `lastError { code, description } | null`.

Statuses: `REQUESTED`, `APPROVED`, `REJECTED`, `CANCELLED`, `PROCESSING` (sent, or waiting on the provider), `SUCCEEDED`, `FAILED`. Reasons: `CHANGED_MIND`, `DAMAGED_OR_DEFECTIVE`, `NOT_AS_DESCRIBED`, `NOT_RECEIVED`, `SERVICE_ISSUE`, `DUPLICATE_PAYMENT`, `OTHER` (`PAYMENT_RECOVERY` and `BOOKING_CANCELLED` are set by the system).

| Method & path                   | Who                                              | Input                                                                                                     | Success                                                                                                                                         | Errors                                                                                                           |
| ------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `POST /refunds`                 | `refunds:request`                                | `{ orderId, amountPaise? (≥ 100, default: all that is left), reason, note? (≤ 500) }` + `Idempotency-Key` | `201` Refund (`REQUESTED`; the amount is reserved)                                                                                              | `400`, `404` not your order, `409` not paid / outside `REFUND_WINDOW_DAYS` / more than is left, `422` key reused |
| `GET /refunds/mine`             | `refunds:request`                                | query: `page`, `limit`, `status?`, `orderId?`                                                             | `200` Refund[] + meta (ORDER refunds only)                                                                                                      |                                                                                                                  |
| `GET /refunds/mine/:id`         | `refunds:request`                                |                                                                                                           | `200` Refund                                                                                                                                    | `404`                                                                                                            |
| `POST /refunds/mine/:id/cancel` | `refunds:request`                                |                                                                                                           | `200` Refund (`CANCELLED`, amount freed)                                                                                                        | `404`, `409` already decided                                                                                     |
| `GET /refunds/selling`          | `refunds:review`                                 | query: `page`, `limit`, `status?`, `orderId?`                                                             | `200` SellerRefund[] + meta (my stores' orders)                                                                                                 | `403` no seller profile                                                                                          |
| `POST /refunds/:id/approve`     | `refunds:review` (seller: own store; admin: any) | `{ note? }`                                                                                               | `200` SellerRefund / AdminRefund (sent to the provider at once: usually `SUCCEEDED`, `PROCESSING` if pending or no answer, `FAILED` if refused) | `403` own request, `404` not your store's, `409` already decided                                                 |
| `POST /refunds/:id/reject`      | `refunds:review`                                 | `{ note }` (required)                                                                                     | `200` (`REJECTED`, amount freed)                                                                                                                | `400`, `403`, `404`, `409`                                                                                       |
| `POST /refunds/issue`           | `refunds:manage`                                 | as `POST /refunds` + `Idempotency-Key`                                                                    | `201` AdminRefund (approved and sent at once; audited)                                                                                          | `404`, `409` not paid / more than is left                                                                        |
| `GET /refunds`                  | `refunds:manage`                                 | query: `page`, `limit`, `status?`, `kind?`, `orderId?`, `paymentId?`                                      | `200` AdminRefund[] + meta                                                                                                                      |                                                                                                                  |
| `GET /refunds/:id`              | `refunds:manage`                                 |                                                                                                           | `200` AdminRefund                                                                                                                               | `404`                                                                                                            |
| `POST /refunds/:id/retry`       | `refunds:manage`                                 |                                                                                                           | `200` AdminRefund (FAILED → re-reserved → sent; audited)                                                                                        | `404`, `409` not FAILED or nothing left to refund                                                                |
| `POST /refunds/:id/sync`        | `refunds:manage`                                 |                                                                                                           | `200` AdminRefund (asks the provider now)                                                                                                       | `404`, `503` provider not answering                                                                              |

## Webhooks (Phase 7)

Details: [webhook-flow.md](webhook-flow.md).

| Method & path                     | Who               | Input                                                             | Success                                          | Errors                                                                                   |
| --------------------------------- | ----------------- | ----------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `POST /webhooks/razorpay`         | Razorpay (signed) | raw body + `X-Razorpay-Signature`, `X-Razorpay-Event-Id`          | `200 { received: true, duplicate }`              | `400` bad signature / unreadable, `404` provider not configured, `503` no webhook secret |
| `POST /webhooks/stripe`           | Stripe (signed)   | raw body + `Stripe-Signature` (`t=…,v1=…`, at most 5 minutes old) | `200 { received: true, duplicate }`              | as above                                                                                 |
| `GET /webhook-events`             | `webhooks:manage` | query: `page`, `limit`, `provider?`, `status?`, `type?`           | `200` WebhookEvent[] + meta                      |                                                                                          |
| `GET /webhook-events/:id`         | `webhooks:manage` |                                                                   | `200` WebhookEvent                               | `404`                                                                                    |
| `POST /webhook-events/:id/replay` | `webhooks:manage` |                                                                   | `200` WebhookEvent (`RECEIVED`, queued; audited) | `404`, `409` already waiting                                                             |

WebhookEvent: `{ id, provider, eventId, type, object (PAYMENT | REFUND | OTHER), providerOrderId, providerPaymentId, providerRefundId, status (RECEIVED | PROCESSED | IGNORED | DEAD), duplicates, attempts, replays, lastError, result, occurredAt, receivedAt, processedAt }`. The provider's payload is not stored.

## Ledger

Phase 8. Details: [ledger-design.md](ledger-design.md).

Shapes:

- LedgerEntry: `{ id, journalId, accountId, accountCode, accountType, kind, currency, side (DEBIT | CREDIT), amountPaise, sellerId, orderId, postedAt }`.
- LedgerJournal: `{ id, key, kind, currency, totalPaise, description, sourceType, sourceId, eventId, reversalOf, postedBy, reason, postedAt, lines: LedgerEntry[] }`. `GET /ledger/journals/:id` adds `reversedBy`.
- LedgerAccount: `{ id, code, type, name, currency, sellerId, debitsPaise, creditsPaise, balancePaise (on the normal side), entryCount }`.

Kinds: `CAPTURE`, `GATEWAY_FEE`, `ORDER_REFUND`, `LATE_PAYMENT`, `RECOVERY_REFUND`, `ADJUSTMENT`, `REVERSAL`. Account codes: `PAYMENT_CLEARING`, `GATEWAY_CLEARING`, `SETTLEMENT_CLEARING`, `SELLER_PAYABLE`, `REFUND_LIABILITY`, `TAX_LIABILITY`, `COMMISSION_REVENUE`, `GATEWAY_FEES`, `PLATFORM_ADJUSTMENTS`.

| Method & path                          | Who                 | Input                                                                                                                                                | Success                                                                                                                                                                                                                                                                                                                        | Errors                                                                             |
| -------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `GET /ledger/accounts`                 | `ledger:read`       | query: `page`, `limit`, `currency?`, `code?`, `sellerId?`                                                                                            | `200` LedgerAccount[] + meta                                                                                                                                                                                                                                                                                                   |                                                                                    |
| `GET /ledger/journals`                 | `ledger:read`       | query: `page`, `limit`, `kind?`, `currency?`, `sourceType?`, `sourceId?`, `sellerId?`, `orderId?`, `from?`, `to?`                                    | `200` LedgerJournal[] + meta (newest first)                                                                                                                                                                                                                                                                                    |                                                                                    |
| `GET /ledger/journals/:id`             | `ledger:read`       |                                                                                                                                                      | `200` LedgerJournal + `reversedBy`                                                                                                                                                                                                                                                                                             | `404`                                                                              |
| `GET /ledger/entries`                  | `ledger:read`       | query: `page`, `limit`, `accountId?`, `code?`, `kind?`, `currency?`, `sellerId?`, `orderId?`, `from?`, `to?`                                         | `200` LedgerEntry[] + meta                                                                                                                                                                                                                                                                                                     |                                                                                    |
| `GET /ledger/trial-balance`            | `ledger:read`       | query: `currency` (required), `to?` (as of)                                                                                                          | `200 { currency, asOf, accounts[{ code, type, name, debitsPaise, creditsPaise, balancePaise }], totalDebitsPaise, totalCreditsPaise, balanced }`                                                                                                                                                                               | `400`                                                                              |
| `GET /ledger/commissions`              | `ledger:read`       | query: `currency` (required), `sellerId?`, `from?`, `to?`                                                                                            | `200 { currency, from, to, sellers[{ sellerId, chargedPaise, reversedPaise, netPaise }], totalNetPaise }`                                                                                                                                                                                                                      | `400`                                                                              |
| `GET /ledger/integrity`                | `ledger:read`       |                                                                                                                                                      | `200 { ok, unbalancedJournals, orphanEntries, currencies, sellerBalanceMismatches, outbox { pending, failing, oldestPendingAt } }`                                                                                                                                                                                             |                                                                                    |
| `GET /ledger/seller-balances/verify`   | `ledger:read`       |                                                                                                                                                      | `200 { checked, mismatches[{ sellerId, currency, storedPaise, ledgerPaise }] }`                                                                                                                                                                                                                                                |                                                                                    |
| `POST /ledger/seller-balances/rebuild` | `ledger:adjust`     |                                                                                                                                                      | `200 { rebuilt, mismatchesFixed }` (audited)                                                                                                                                                                                                                                                                                   | `403`                                                                              |
| `POST /ledger/journals`                | `ledger:adjust`     | `{ currency, reason (5–500), lines[2–50]{ account, side, amountPaise ≥ 1, sellerId? (required for SELLER_PAYABLE), orderId? } }` + `Idempotency-Key` | `201` LedgerJournal (`ADJUSTMENT`; audited)                                                                                                                                                                                                                                                                                    | `400` unbalanced / seller missing, `403`, `404` seller not found, `422` key reused |
| `POST /ledger/journals/:id/reverse`    | `ledger:adjust`     | `{ reason (5–500) }` + `Idempotency-Key`                                                                                                             | `201` LedgerJournal (`REVERSAL`, `reversalOf` = id; audited)                                                                                                                                                                                                                                                                   | `403`, `404`, `409` already reversed / is a reversal                               |
| `GET /earnings`                        | `earnings:read-own` |                                                                                                                                                      | `200 [{ currency, grossSalesPaise, refundedToCustomersPaise, commissionPaise, taxHeldPaise, adjustmentsPaise, balancePaise, lastPostedAt, pendingPaise, availablePaise, heldPaise, inTransitPaise, deficitPaise, paidOutPaise }]` (own only; payout parts: [settlement-engine.md](settlement-engine.md#what-a-seller-is-owed)) | `403` no seller profile                                                            |
| `GET /earnings/entries`                | `earnings:read-own` | query: `page`, `limit`, `currency?`, `kind?`, `orderId?`                                                                                             | `200` LedgerEntry[] + meta (own `SELLER_PAYABLE` lines only)                                                                                                                                                                                                                                                                   | `403`                                                                              |

Dates (`from`, `to`) are ISO 8601; `from` is inclusive, `to` exclusive.

## Settlements (Phase 9)

Rules, rails and failure handling: [settlement-engine.md](settlement-engine.md).

Transfer: `{ id, settlementId, sellerId, currency, amountPaise, rail (SIMULATOR | RAZORPAY_ROUTE), accountId, status, providerTransferId, providerStatus, submitAttempts, lastError: { code, description } | null, initiatedAt, processedAt, settledAt, failedAt, reversedAt, createdAt, updatedAt }`. Statuses: `CALCULATED`, `INITIATED`, `PROCESSED`, `SETTLED`, `FAILED`, `REVERSED`.

Settlement: `{ id, key, trigger (SCHEDULED | MANUAL), createdBy, status (PROCESSING | COMPLETED | COMPLETED_WITH_FAILURES), minPayoutPaise, holdDays, cutoffAt, totals: [{ currency, amountPaise, transfers }], skipped: [{ sellerId, currency, reason, availablePaise }], counts: { <status>: n }, completedAt, createdAt }`. `GET /settlements/:id` and `POST /settlements` add `transfers: Transfer[]`.

SellerPayouts: `{ sellerId, routeAccountId, payoutHold: { reason, by, at } | null, earnings: [{ currency, balancePaise, pendingPaise, inTransitPaise, heldPaise, availablePaise, deficitPaise, paidOutPaise }] }`.

| Method & path                                       | Who                    | Input                                                           | Success                                                                                                          | Errors                                                                                                       |
| --------------------------------------------------- | ---------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `GET /settlements/mine`                             | `settlements:read-own` | query: `page`, `limit`, `status?`                               | `200` Transfer[] + meta (own payouts only)                                                                       | `404` no seller profile                                                                                      |
| `GET /settlements/preview`                          | `settlements:manage`   |                                                                 | `200 { cutoffAt, transfers: [{ sellerId, currency, amountPaise, rail, accountId }], skipped }` (nothing written) |                                                                                                              |
| `POST /settlements`                                 | `settlements:manage`   | `{}` + `Idempotency-Key` (required)                             | `201` Settlement with transfers (made and sent at once; audited)                                                 | `400` no key, `409` a payout for one of the sellers started meanwhile, `422` key reused with another request |
| `GET /settlements`                                  | `settlements:manage`   | query: `page`, `limit`, `status?`                               | `200` Settlement[] + meta                                                                                        |                                                                                                              |
| `GET /settlements/:id`                              | `settlements:manage`   |                                                                 | `200` Settlement with transfers                                                                                  | `404`                                                                                                        |
| `GET /settlements/transfers`                        | `settlements:manage`   | query: `page`, `limit`, `status?`, `sellerId?`, `settlementId?` | `200` Transfer[] + meta                                                                                          |                                                                                                              |
| `GET /settlements/transfers/:id`                    | `settlements:manage`   |                                                                 | `200` Transfer                                                                                                   | `404`                                                                                                        |
| `POST /settlements/transfers/:id/sync`              | `settlements:manage`   |                                                                 | `200` Transfer (asks the rail now; also re-checks `SETTLED` for a reversal)                                      | `404`, `503` rail not answering                                                                              |
| `POST /settlements/transfers/:id/cancel`            | `settlements:manage`   |                                                                 | `200` Transfer (`FAILED`, `CANCELLED`; money still owed; audited)                                                | `404`, `409` already sent                                                                                    |
| `GET /settlements/sellers/:sellerId`                | `settlements:manage`   |                                                                 | `200` SellerPayouts                                                                                              | `404`                                                                                                        |
| `PUT /settlements/sellers/:sellerId/payout-account` | `settlements:manage`   | `{ routeAccountId: "acc_..." \| null }`                         | `200` SellerPayouts (audited)                                                                                    | `400`, `404`                                                                                                 |
| `POST /settlements/sellers/:sellerId/hold`          | `settlements:manage`   | `{ reason (5–500) }`                                            | `200` SellerPayouts (no batch pays this seller; audited)                                                         | `400`, `404`                                                                                                 |
| `POST /settlements/sellers/:sellerId/release`       | `settlements:manage`   |                                                                 | `200` SellerPayouts (audited)                                                                                    | `404`, `409` not on hold                                                                                     |

## Reconciliation (Phase 9)

What is compared and how items are fixed: [reconciliation.md](reconciliation.md).

ReconciliationRun: `{ id, from, to, trigger, triggeredBy, status (RUNNING | COMPLETED | FAILED), checked: { PAYMENT, REFUND, TRANSFER, SETTLEMENT }, issues: { <issue>: n }, errors: string[] (what could not be checked), startedAt, finishedAt }`.

ReconciliationItem: `{ id, runId, kind (PAYMENT | REFUND | TRANSFER | SETTLEMENT), issue, provider, internalId, providerId, internalAmountPaise, providerAmountPaise, internalState, providerState (DONE | PENDING | FAILED), currency, providerFeePaise, detail, status (OPEN | RESOLVED | IGNORED), reprocessedAt, reprocessResult, resolvedBy, resolvedAt, note, createdAt }`.

All endpoints need `reconciliation:manage` (admin, super admin).

| Method & path                              | Input                                                                       | Success                                                                  | Errors                                  |
| ------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------- |
| `POST /reconciliation/runs`                | `{ from, to }` (ISO dates, `to` after `from`, at most 31 days)              | `201` ReconciliationRun (runs to the end before answering; audited)      | `400`, `409` another run is in progress |
| `GET /reconciliation/runs`                 | query: `page`, `limit`                                                      | `200` ReconciliationRun[] + meta (newest first)                          |                                         |
| `GET /reconciliation/runs/:id`             |                                                                             | `200` ReconciliationRun                                                  | `404`                                   |
| `GET /reconciliation/items`                | query: `page`, `limit`, `runId?`, `status?`, `kind?`, `issue?`, `provider?` | `200` ReconciliationItem[] + meta                                        |                                         |
| `POST /reconciliation/items/:id/reprocess` |                                                                             | `200` ReconciliationItem (`reprocessResult` says what was done; audited) | `404`, `409` closed, or needs a person  |
| `POST /reconciliation/items/:id/resolve`   | `{ status: RESOLVED \| IGNORED, note (5–500) }`                             | `200` ReconciliationItem (audited)                                       | `400`, `404`, `409` already closed      |

## Bookings

Rules and flows: [bookings.md](bookings.md).

Booking: `{ id, orderId, productId, productTitle, storeId, sellerId, customerId, slotStart, slotEnd, status (CONFIRMED | CANCELLED | COMPLETED | NO_SHOW; admins also see HELD | RELEASED), rescheduleCount, history: [{ fromStart, toStart, by, at }], confirmedAt, cancelledAt, cancelledBy (CUSTOMER | SELLER | ADMIN), cancelReason, refundId, completedAt, completedBy (… | SYSTEM), noShowAt, createdAt }`.

| Method & path                                                                  | Who                   | Input                                                                                      | Success                                                                   | Errors                                                                                     |
| ------------------------------------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `GET /bookings/mine`                                                           | `bookings:read-own`   | query: `page`, `limit`, `status?`, `when?` (`upcoming` soonest first, `past` newest first) | `200` Booking[] + meta (paid statuses unless `status` is given)           |                                                                                            |
| `GET /bookings/mine/:id`                                                       | `bookings:read-own`   |                                                                                            | `200` Booking                                                             | `404`                                                                                      |
| `POST /bookings/mine/:id/cancel`                                               | `bookings:read-own`   | `{ reason? (3–500) }` or no body                                                           | `200` Booking (`CANCELLED`, `refundId` set when money was left to refund) | `404`, `409` not confirmed / inside `BOOKING_CANCEL_CUTOFF_HOURS` / changed meanwhile      |
| `POST /bookings/mine/:id/reschedule`                                           | `bookings:read-own`   | `{ slotStart }` (ISO, a slot from `GET /products/:id/slots`)                               | `200` Booking (moved, `rescheduleCount` + 1)                              | `400`, `404`, `409` inside the cutoff / limit reached / not a free slot / full / same time |
| `GET /bookings/selling`                                                        | `bookings:manage-own` | query: `page`, `limit`, `status?`, `productId?`, `from?`, `to?` (slot start)               | `200` Booking[] + meta, soonest first (own stores)                        | `404` no seller profile                                                                    |
| `GET /bookings/selling/:id`                                                    | `bookings:manage-own` |                                                                                            | `200` Booking                                                             | `404`                                                                                      |
| `POST /bookings/selling/:id/cancel`                                            | `bookings:manage-own` | `{ reason? }`                                                                              | `200` Booking (refunded in full, until the booking ends)                  | `404`, `409`                                                                               |
| `POST /bookings/selling/:id/reschedule`                                        | `bookings:manage-own` | `{ slotStart }`                                                                            | `200` Booking (does not use the customer's moves)                         | `404`, `409`                                                                               |
| `POST /bookings/selling/:id/complete`                                          | `bookings:manage-own` |                                                                                            | `200` Booking (`COMPLETED`)                                               | `404`, `409` not started yet                                                               |
| `POST /bookings/selling/:id/no-show`                                           | `bookings:manage-own` |                                                                                            | `200` Booking (`NO_SHOW`)                                                 | `404`, `409` not ended yet                                                                 |
| `GET /bookings`                                                                | `bookings:manage`     | query: as `/selling` + `sellerId?`, `customerId?` (every status)                           | `200` Booking[] + meta, newest slot first                                 |                                                                                            |
| `GET /bookings/:id`, `POST /bookings/:id/{cancel,reschedule,complete,no-show}` | `bookings:manage`     | as above                                                                                   | as above (`cancelledBy: ADMIN`)                                           | `404`, `409`                                                                               |

All changes are audited (`booking.cancelled`, `booking.rescheduled`, `booking.completed`, `booking.no_show`).

## Notifications

Flow and wording: [notifications.md](notifications.md). Every endpoint needs `notifications:read-own` (all roles) and works on the signed-in user's own data.

Notification: `{ id, type, title, body, link, readAt, createdAt }`. Types: `ORDER_PAID`, `NEW_ORDER`, `REFUND_REQUESTED`, `REFUND_APPROVED`, `REFUND_SUCCEEDED`, `BOOKING_CANCELLED`, `BOOKING_RESCHEDULED`, `PAYOUT_PROCESSED`, `PAYOUT_FAILED`, `SELLER_APPROVED`, `SELLER_REJECTED`.

| Method & path                          | Input                                      | Success                                                          | Errors |
| -------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------- | ------ |
| `GET /notifications/mine`              | query: `page`, `limit`, `unread?` (`true`) | `200` Notification[] + meta (`unread`: all unread), newest first |        |
| `GET /notifications/mine/unread-count` |                                            | `200 { unread }`                                                 |        |
| `POST /notifications/mine/:id/read`    |                                            | `200` Notification (the first read time is kept)                 | `404`  |
| `POST /notifications/mine/read-all`    |                                            | `200 { marked }`                                                 |        |
| `GET /notifications/preferences`       |                                            | `200 { notifyByEmail }`                                          |        |
| `PUT /notifications/preferences`       | `{ notifyByEmail: boolean }`               | `200 { notifyByEmail }`                                          | `400`  |

## Analytics

What each number means: [analytics.md](analytics.md). Query for both: `from?`, `to?` (ISO; default the last 30 days, at most 366), `interval?` (`day` | `week` | `month`), `currency?` (default `INR`). Errors: `400` (bad window, interval or currency), `403`.

| Method & path             | Who                                                             | Success                                                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /analytics/seller`   | `analytics:read-own` (own data; `403` without a seller profile) | `200 { window, summary, series[], topProducts[], bookings }`                                                                                                                    |
| `GET /analytics/platform` | `analytics:read-all`                                            | `200 { window, summary, series[], payments: { attempts, captured, failed, successRateBps, byProvider[], byMethod[] }, topSellers[], topProducts[], bookings, growth, payouts }` |

Summary: `{ orders, grossSalesPaise, refunds, refundedPaise, netSalesPaise, commissionPaise, taxPaise, sellerEarningsPaise, averageOrderPaise, refundRateBps }`. Series item: `{ period (YYYY-MM-DD, start of the day/week/month), orders, grossSalesPaise, refundedPaise, commissionPaise, netSalesPaise }`.

## Not separate groups

- **Entitlements:** digital purchases are `downloadGrants`, served under `GET /orders/mine/:id/items/:itemId/download` (limits, expiry, revocation on refund).
- **Payment routing:** under `/payment-providers` (`GET /payment-providers/routing-preview`).
