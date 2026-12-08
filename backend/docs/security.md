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

| Area                  | Control                                                                                                                                                                                            | Where                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Upload type           | The real type is detected from the file's bytes (`file-type`); the file name and the client's `Content-Type` are ignored. Images: JPEG/PNG/WebP. Digital files: PDF/ZIP/EPUB/MP3/MP4/JPEG/PNG      | `storage.service.ts` (`detectFileType`)     |
| Upload size           | multer memory storage with a hard byte limit (`UPLOAD_IMAGE_MAX_BYTES` 5 MB, `UPLOAD_FILE_MAX_BYTES` 10 MB), one file per request, `413` over the limit                                            | `upload.middleware.ts`                      |
| Upload order          | Upload routes check login, permission and ownership before the body is read, and are mounted before the JSON-only middleware                                                                       | `upload.routes.ts`, `app.ts`                |
| Private digital files | Stored as Cloudinary `raw` + `private`: no public URL exists. The storage id is never returned by the API                                                                                          | `storage.service.ts`, `toPublicProduct`     |
| Download links        | Signed locally, expire after `DOWNLOAD_URL_TTL_SECONDS` (300 s), `Cache-Control: no-store`. Sellers get them for their own files; buyers only for paid orders, within the download limit (Phase 5) | `getDigitalDownloadUrl`                     |
| File names            | Paths, control characters and `<>:"/\|?*` removed before a name is stored or used in a download                                                                                                    | `cleanFileName`                             |
| File integrity        | SHA-256 of every digital file stored with it                                                                                                                                                       | `uploadDigitalFile`                         |
| Ownership             | Every seller query filters by `ownerUserId`; another seller's store or product answers `404`, never `403`, so ids cannot be probed                                                                 | `getOwnedStore`, product service            |
| Seller standing       | Only `APPROVED` sellers can manage stores/products; suspending a seller or store hides everything in one transaction                                                                               | `getApprovedSeller`, `syncSellerVisibility` |
| Server-side prices    | The cart stores no prices; every read re-prices from the database. Client-sent prices are ignored (tested). Sellers cannot buy from their own store                                                | `cart.service.ts`                           |
| Stock races           | Conditional atomic updates; stock never goes negative or below reserved (tested with concurrent requests)                                                                                          | `changeStock`                               |
| Moderation            | Admins can suspend stores/sellers and block products; a blocked product cannot be republished by the seller; all moderation is audited                                                             | `store.service.ts`, `moderateProduct`       |
| Query injection       | `sanitizeFilter` on globally; text search uses `$text` (no user regex); operator-shaped query keys (`type[$ne]=`) are dropped by Zod (tested)                                                      | `db.ts`, `searchProducts`                   |
| Secret redaction      | `apiSecret` / `api_secret` added to log redaction                                                                                                                                                  | `config/logger.ts`                          |

## Checkout and orders (Phase 4)

| Area                 | Control                                                                                                                                                                                                    | Where                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Server-side amounts  | Checkout schemas accept no prices; every price, tax, discount, shipping charge and commission is computed from the database inside the transaction. Extra fields such as `totalPaise` are ignored (tested) | `checkout.service.ts`, `utils/pricing.ts` |
| Integer money        | All maths in whole paise with BigInt helpers; discount allocation and tax splits always add up exactly (property test over 300 random orders)                                                              | `utils/pricing.ts`                        |
| Overselling          | Stock, slot places and coupon uses are each taken with one conditional atomic update inside the checkout transaction; concurrent checkouts for the last unit/place/use give exactly one winner (tested)    | `holdStock`, `holdSlot`, `holdCoupon`     |
| All or nothing       | Holds, orders, checkout and outbox event are written in one transaction: a failure leaves nothing held                                                                                                     | `createCheckout`                          |
| Release exactly once | Each hold flips `HELD → RELEASED` with a conditional update before its units are returned; cancel and expiry can run any number of times (tested)                                                          | `releaseCheckout`                         |
| Holding abuse        | One open checkout per user (unique partial index); holds expire after `CHECKOUT_TTL_MINUTES`; 10 units per line, 50 lines                                                                                  | `checkout.model.ts`                       |
| Order privacy        | Buyers see only their orders, sellers only their stores' orders (others get `404`); commission and seller net are never sent to buyers (tested)                                                            | `order.service.ts`                        |
| Immutable snapshots  | Order items, prices, totals, coupon and address are `immutable` in the schema; changes through Mongoose are dropped (tested)                                                                               | `order.model.ts`                          |
| Commission control   | Only admins manage rules; one active rule per target (unique index); orders keep the rate they used; changes audited                                                                                       | `commission.service.ts`                   |
| Coupons              | Codes unique marketplace-wide, seller can only use own stores, discount cannot be edited after creation, usage limit enforced atomically                                                                   | `coupon.service.ts`                       |
| Background jobs      | BullMQ on dedicated Redis connections; jobs are safe to run twice; retries with exponential backoff; failed jobs kept (dead-letter list); a sweep every minute covers lost jobs                            | `jobs/checkout-expiry.job.ts`             |

### Known trade-offs (Phase 4)

- ~~**Starting a new checkout cancels the open one.**~~ Since Phase 5 this is refused while the open checkout's payment is being captured; before that it is safe (nothing can be captured for a closed checkout).
- **No idempotency key on `POST /checkout`.** The one-open-checkout rule makes a double submit harmless (the second replaces the first). `Idempotency-Key` handling arrives with payment orchestration (Phase 6).
- **Tax collected at source (TCS) / TDS (194-O)** and GST on the platform commission are not computed yet (ledger, Phase 8).

## Payments (Phase 5)

| Area                    | Control                                                                                                                                                                                                  | Where                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Amount                  | The payment amount is copied from the checkout's immutable totals; the provider order and every authorised amount are compared with it, and a different amount is never captured (tested)                | `startPayment`, `settle`                   |
| Signature               | HMAC-SHA256 of `order_id\|payment_id` with the key secret, compared in constant time; a forged signature or another order's reply is refused (tested)                                                    | `razorpay.provider.ts`, `verifyPayment`    |
| Never trust the browser | Even with a valid signature, the outcome comes from fetching the payment from Razorpay; only `CAPTURED` fulfils orders                                                                                   | `verifyPayment`, `fulfil`                  |
| Manual capture          | Money is captured only while the checkout holds its stock (lock first, capture second); a payment arriving after expiry is not captured and the bank releases it (tested)                                | `captureAndFulfil`                         |
| Uncertain outcomes      | Timeouts and 5xx are `UNCERTAIN`: never marked failed, the lock stays, reconcile finishes later (tested with a lost capture reply and with the provider down)                                            | `payment-provider.ts`, `expireDueCheckout` |
| Exactly once            | One payment per checkout (unique index), one provider order (claim), one attempt per provider payment (unique index); fulfilment is conditional, so repeated or concurrent verifies fulfil once (tested) | `payment.service.ts`                       |
| State machine           | Allowed moves in one table; every change is a conditional update filtered by the allowed source statuses                                                                                                 | `utils/payment-state.ts`                   |
| Ownership               | Customers only see and act on their own payments (`404` otherwise); listing, inspecting attempts and reconciling any payment need admin permissions (tested)                                             | `payment.routes.ts`                        |
| Secrets                 | `RAZORPAY_KEY_SECRET` never leaves the server (only the key id is sent to the browser); `keySecret` and `signature` fields are redacted in logs; keys required in production                             | `env.ts`, `config/logger.ts`               |
| Late money              | A payment captured for a closed checkout (e.g. auto-capture turned on in the dashboard) is flagged `refundRequired` with a `payment.refund_required` outbox event (tested)                               | `fulfil`                                   |
| Download limits         | Download links only for paid orders; the limit is one atomic update (tested with concurrent clicks)                                                                                                      | `getMyDownloadUrl`                         |

### Known trade-offs (Phase 5)

- **Refunds are not executed yet** (Phase 7): payments flagged `refundRequired` must be refunded by hand from the Razorpay dashboard until then.
- **No webhooks yet** (Phase 7): recovery relies on the browser's verify call, the customer's reconcile button and the expiry worker's reconcile.
- Razorpay's `manual_expiry_period` is set to the checkout TTL + 15 minutes. If Razorpay refuses this value for an account, order creation fails with `503` (visible in the sandbox test).

## Payment orchestration (Phase 6)

| Area                  | Control                                                                                                                                                                                             | Where                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Idempotency           | `Idempotency-Key` required on payment start and provider switch; atomic reservation (unique index), payload hash → `422` on reuse, concurrent duplicates → `409`, replay of stored answers (tested) | `idempotency.middleware.ts`           |
| No double charge      | A payment changes provider only after the old provider answers and shows no try in flight; an `UNCERTAIN` answer blocks the switch (tested with the provider down)                                  | `switchPaymentProvider`               |
| Abandoned orders      | Stripe orders are cancelled before switching; money arriving on an abandoned order is never captured, and money the provider captured by itself is flagged for refund (tested)                      | `settle`, `switchPaymentProvider`     |
| Provider-side retries | Stripe calls carry an `Idempotency-Key` (order: per payment and attempt time; capture: per charge), so a retried call cannot create or capture twice                                                | `stripe.provider.ts`, `orderInput`    |
| Stripe confirmation   | Stripe has no browser signature: `verifyPayment` always answers false and the outcome is read from Stripe's charges for that PaymentIntent                                                          | `stripe.provider.ts`, `verifyPayment` |
| Admin limits          | Routing settings cannot promise a currency or method the adapter cannot handle; changes and health resets are audited; only `payment-providers:manage` (admins) (tested)                            | `payment-provider.service.ts`         |
| Secrets               | `STRIPE_SECRET_KEY` never leaves the server; the admin API shows only `mode` (TEST/LIVE); `secretKey`, `clientSecret`, `client_secret` are redacted in logs; the client secret is never stored      | `env.ts`, `config/logger.ts`          |
| Config                | Stripe keys both or none, and both test or both live (tested)                                                                                                                                       | `env.ts`                              |

### Known trade-offs (Phase 6)

- Razorpay cannot cancel an order, so a customer who still has the old Razorpay window open after switching could authorise there; that money is never captured and the bank releases it (Razorpay releases uncaptured authorisations after `manual_expiry_period`).
- The circuit breaker is shared through MongoDB, so a provider outage costs one database write per failed call; healthy calls cost nothing unless the provider was failing.
- Idempotency covers the HTTP layer; a request killed after the provider call but before the answer is saved frees its key after 60 s, and the retry is still safe because the payment logic itself is idempotent (one payment per checkout, claimed provider orders, provider idempotency keys).

## Webhooks and refunds (Phase 7)

| Area                 | Control                                                                                                                                                                                               | Where                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Webhook authenticity | Signature checked on the raw bytes with the webhook secret, constant-time compare; Stripe signatures older than 5 minutes refused (replay); no secret configured → `503`, never "accept all" (tested) | `parseRazorpayWebhook`, `parseStripeWebhook` |
| Webhook content      | Never trusted: an event only names a payment/refund; the worker fetches the current state from the provider and applies it with idempotent, forward-only updates (tested out of order and duplicated) | `webhook.service.ts`                         |
| Durability           | Events are saved before the `200`; unique `{ provider, eventId }`; retries with backoff, `DEAD` list, audited admin replay, sweep for events never queued (tested)                                    | `webhookEvents`, `webhook.job.ts`            |
| Privacy              | Webhook payloads (email, phone, card details) are not stored, only ids and a body hash; signature headers are redacted in logs                                                                        | `webhook-event.model.ts`, `logger.ts`        |
| Over-refunding       | `pending + refunded ≤ order total` enforced by one conditional `$inc` in the refund's transaction (tested with 5 concurrent requests); `Idempotency-Key` required on refund creation                  | `refund.service.ts`                          |
| Double refunds       | Our refund id is the provider receipt; after "no answer" the payment's refunds are listed before anything is sent again, and only after 2 minutes (tested with a lost reply: one refund)              | `syncRefund`                                 |
| Authorization        | Customers: own orders, within `REFUND_WINDOW_DAYS`. Sellers: approve/reject only their stores' refunds, never their own request. Admins: everything, every decision audited (tested)                  | `refund.routes.ts`, `loadForReview`          |
| Access revocation    | A fully refunded order loses its downloads (`revokedAt`) (tested)                                                                                                                                     | `completeRefund`, `getMyDownloadUrl`         |
| Late-money bug fixed | A partly refunded payment is no longer mistaken for "captured for a closed checkout" on reconcile (it would have been flagged for a second refund) (tested)                                           | `fulfil`                                     |

### Known trade-offs (Phase 7)

- Webhook endpoints sit before the per-IP rate limit (providers burst from few IPs); a forged flood costs one HMAC per request. A provider IP allowlist or a separate limit can be added in Phase 10.
- Razorpay refunds have no idempotency key: a lost reply is handled by listing refunds and matching our receipt, with a 2-minute wait before any re-send. If Razorpay were slower than that to list a new refund, a re-send could happen; Razorpay itself refuses refunds above the captured amount, which caps the damage at what is left on the payment.
- Refunds do not cancel service bookings (product decision); restocking happens on a full refund without tracking a physical return.

## Ledger (Phase 8)

| Area                 | Control                                                                                                                                                                      | Where                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Correct books        | Every journal is checked before posting: balanced (BigInt sums), positive whole paise, one currency, known accounts, a seller on seller lines (unit tested)                  | `utils/ledger.ts` `checkJournal`     |
| History can't change | Journals, entries and accounts are append-only through the models; corrections are reversal journals, reversed at most once (unique index) (tested)                          | `models/append-only.ts`              |
| No double posting    | Unique journal key per source; journal, entries, balances and the outbox mark in one transaction; three concurrent publishers post once (tested)                             | `ledger.service.ts`                  |
| Amounts not trusted  | The publisher rebuilds lines from the immutable order totals and refund split and checks them against the event's amount, rather than copying amounts from the event         | `draftsFor`                          |
| Manual postings      | Super admin only (`ledger:adjust`), `Idempotency-Key` required, reason required, `postedBy` on the journal and an audit entry in the same transaction (tested)               | `ledger.routes.ts`, `postAdjustment` |
| Seller data          | `/earnings` resolves the seller from the token; the seller filter is set server-side after the query filters, so a query can't widen it (tested with another seller's order) | `listMyEarningEntries`               |
| Detecting tampering  | `GET /ledger/integrity` re-adds every journal, finds orphan entries, checks every currency balances, compares seller balances with the entries, lists failing outbox events  | `checkIntegrity`                     |

### Known trade-offs (Phase 8)

- Append-only is enforced in the application (mongoose middleware). Someone with direct database access can still change rows; the integrity check detects unbalanced or orphaned results. A database role without update/delete on the ledger collections is a Phase 10 hardening item.
- Admins (`ledger:read`) see every seller's earnings and commissions; that is intended for finance operations.

## Settlements and reconciliation (Phase 9)

| Area                   | Control                                                                                                                                                                     | Where                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Pay only what is owed  | Payout amounts come from the ledger (`SELLER_PAYABLE`), less orders still in the refund window and open payouts; never from a request or from `sellerBalances` (tested)     | `utils/settlement.ts` `splitEarnings` |
| Never pay twice        | Scheduled batch key per day (unique); `Idempotency-Key` on manual batches; unique `openKey` per seller and currency; the send is claimed by a conditional update (tested)   | `settlement.service.ts`               |
| Not "paid" too early   | The seller payable only goes down when the rail says `processed`; a timeout is never a failure; a lost reply is found by receipt before any re-send (tested)                | `applyRailState`, `syncTransfer`      |
| Payout destination     | Only admins set a seller's Route linked account (format checked, audited); sellers can't change where money goes                                                            | `setPayoutAccount`                    |
| Admin controls audited | Manual batches, cancels, holds, releases, payout account changes, reconciliation runs, reprocess and resolve are all written to `auditLogs` with IP and request id (tested) | `recordAudit`                         |
| Seller data            | `/settlements/mine` resolves the seller from the token; every other settlement endpoint needs `settlements:manage` (tested)                                                 | `settlement.routes.ts`                |
| Reconciliation is safe | Runs only read from providers; reprocess reuses idempotent code and refuses anything that would invent money (unknown payments, different fees need a person) (tested)      | `reconciliation.service.ts`           |

### Known trade-offs (Phase 9)

- The simulator is the default rail. It is clearly labelled (`rail: SIMULATOR`) and pays nobody; production with real payouts needs `SETTLEMENT_PROVIDER=RAZORPAY_ROUTE` and Route activated by Razorpay.
- Razorpay `POST /transfers` has no idempotency key. A lost reply is handled by searching for our receipt first and waiting 2 minutes before re-sending, which covers normal delays but not a rail that shows a transfer hours late.

## Production hardening (Phase 10)

### Security review findings and fixes

An independent read-through of every route, service and config path (2026-12-08). Nothing critical: authorization, ownership, mass assignment, injection, JWT/refresh handling, webhook signatures and amount checks were confirmed sound. Five issues were found, all fixed and tested:

| Severity | Issue                                                                                                                                                                                                     | Fix                                                                                                                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Medium   | A digital product's `accessDays` was shown to buyers but never enforced: download links kept working forever                                                                                              | `downloadGrants.expiresAt` = payment + `accessDays`; the atomic download update requires it to be in the future; `409` "expired", and an expired attempt uses no download (`tests/integration/downloads.test.ts`) |
| Medium   | `TRUST_PROXY` defaulted to 0 in production: behind Render every client has the proxy's IP, so one attacker's 20 bad logins locked everyone out (one shared rate-limit bucket), and audit IPs were useless | Production refuses to start unless `TRUST_PROXY` is set explicitly; also refuses plain-`http` CORS and frontend URLs for real hosts, and `REFRESH_COOKIE_SECURE=false` (`tests/unit/config.test.ts`)              |
| Low      | The Stripe `client_secret` was kept for a day in `idempotencyRecords.responseBody` (the stored answer to `POST /payments`), contradicting "never stored"                                                  | The middleware stores the answer with every `clientSecret` set to null. A replay gets null, and a new request fetches a fresh secret (tested)                                                                     |
| Low      | `GET /health/ready` (public) returned the raw dependency error, which can name internal hosts and ports                                                                                                   | The public answer says only which dependency is down; the reason goes to the log                                                                                                                                  |
| Low      | Uploads read up to 10 MB into memory before checking that the store or product belongs to the caller                                                                                                      | An ownership check runs before multer: `404` before the body is read, nothing stored (tested)                                                                                                                     |

Also checked: `npm audit --omit=dev` reports 0 vulnerabilities in both apps (2026-12-08).

### Ledger database role

Append-only is enforced by the models. On Atlas, the API's database user can also be denied updates and deletes on the ledger at the database level, so a bug or a leaked credential can't rewrite history. Atlas privileges only add up, so grant update and delete per collection rather than database-wide. Create the role in Atlas (Database Access → Custom Roles):

| Resource                                                                                                   | Actions                                                                               |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| database `payflow` (all collections)                                                                       | `find`, `insert`, `createCollection`, `createIndex`, `listCollections`, `listIndexes` |
| `payflow.<collection>` for **every collection except** `ledgerAccounts`, `ledgerJournals`, `ledgerEntries` | `update`, `remove`                                                                    |

Every other collection needs `update` and `remove` (`users`, `sessions`, `orders`, `payments`, `transfers`, `idempotencyRecords` and so on). Their names are in [database-design.md](database-design.md), and `db.getCollectionNames()` lists them. A collection added later needs its line. TTL deletes (sessions, idempotency records) are done by the server, not the user, so they keep working.

### Known trade-offs (Phase 10)

- Test payment keys (`rzp_test_`, `sk_test_`) are allowed in production, so a demo deploy can run without a verified merchant account. Check the keys before taking real customers.
- Every 4xx is logged at `warn` (the request logger). Under a flash sale, the sold-out `409`s add many warn lines; filter on `msg` for alerts.

## Bookings, notifications and analytics

| Area                     | Control                                                                                                                                                                                                            | Where                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Who may change a booking | The role comes from the route (`/mine`, `/selling`, admin), never the request. Customers only reach their own bookings, sellers only their stores' (404 otherwise) (tested)                                        | `booking.routes.ts`, `loadBooking`          |
| Refund amount            | A cancellation refunds the line's price from the immutable order, capped by what is left on the order through the same reservation as every refund; customers can't choose the `BOOKING_CANCELLED` reason (tested) | `cancellationRefund`, `createBookingRefund` |
| Double changes           | Every booking change is conditional on the status and slot that were read; reschedules never overbook (the slot counter's conditional `$inc`) (tested)                                                             | `booking.service.ts`                        |
| Notifications            | Only the owner can list or read them (the user comes from the token); emails go to the account's address, never one from a request; the link is a path in our own app                                              | `notification.service.ts`                   |
| Email opt-out            | Users can turn notification emails off; account and security emails are always sent                                                                                                                                | `notifyByEmail`                             |
| Analytics                | Sellers get their own numbers only (seller from the token); the platform report is admin-only (tested)                                                                                                             | `analytics.routes.ts`                       |

## Planned controls

| Phase | Control                                                                                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 ✅  | Done, see above                                                                                                                                                 |
| 3 ✅  | Done, see above                                                                                                                                                 |
| 4 ✅  | Done, see above                                                                                                                                                 |
| 5 ✅  | Done, see above                                                                                                                                                 |
| 6 ✅  | Done, see above                                                                                                                                                 |
| 7 ✅  | Done, see above                                                                                                                                                 |
| 8 ✅  | Done, see above                                                                                                                                                 |
| 9 ✅  | Done, see above                                                                                                                                                 |
| 10 ✅ | Security review and fixes, dependency audit, load testing, production config checks, ledger role (above). No CI by decision ([deployment.md](deployment.md#ci)) |

## Never

- Trust amounts or payment success reported by the frontend.
- Log secrets, tokens, card data or full request bodies.
- Call external providers inside a database transaction.
- Treat a provider timeout as a payment failure.
