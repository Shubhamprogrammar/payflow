# Architecture

## Shape of the system

PayFlow is a **modular monolith**. There is one deployable API process organised as routes, controllers, services and models, plus a separate Next.js frontend. Microservices are deliberately deferred. Payment correctness depends on multi-document ACID transactions (order + payment + ledger journal in one commit), and a single database with one transaction boundary is far simpler to get right than distributed sagas.

```text
            ┌──────────────┐       HTTPS / JSON        ┌───────────────────────────────┐
 Browser ──▶│  Next.js web │ ────────────────────────▶ │  PayFlow API (Express 5)      │
            │  (Vercel)    │   /api/v1/*               │  ┌─────────────────────────┐  │
            └──────────────┘                           │  │ routes → controllers →  │  │
                                                       │  │ services → models       │  │
 Razorpay / Stripe ── webhooks (raw body, HMAC) ─────▶ │  │ (+ middlewares, utils)  │  │
                                                       │  │                         │  │
                                                       │  └─────────────────────────┘  │
                                                       └──────┬──────────────┬─────────┘
                                                              │              │
                                                    ┌─────────▼───┐   ┌──────▼──────┐
                                                    │ MongoDB     │   │ Redis       │
                                                    │ replica set │   │ rate limit, │
                                                    │ (txns)      │   │ BullMQ      │
                                                    └─────────────┘   └─────────────┘
```

## Functional core, imperative shell

- **No class-based services.** Services are plain functions. An ESLint rule (`no-restricted-syntax: ClassDeclaration`) enforces this in backend code.
- **`createApp` does no I/O.** It takes config, logger, health checks and an optional rate-limit store. `server.ts` connects to MongoDB/Redis and passes the real ones in; tests pass fakes.
- **Pure business logic.** Calculations such as money, basis points, allocation and readiness derivation are pure functions with exhaustive unit tests.
- **Errors are data.** `createAppError(code, message)` returns a tagged `Error` (`isAppError: true`). There is no inheritance hierarchy, and `isAppError` is a type guard.
- **Immutable money.** `Money` values are frozen.

### Composition root

`src/server.ts` is the only module that:

1. reads `process.env` (via `loadConfig`, itself a pure function of its input),
2. opens MongoDB and Redis connections,
3. wires real implementations (Redis rate-limit store, health checks) into `createApp`,
4. owns process lifecycle (signals, graceful shutdown).

## Folder layout

The backend uses a flat MVC-style layout. A request goes `routes → controllers → services → models`.

| Path           | Purpose                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config/`      | `env.ts` (Zod-validated config), `constants.ts`, `logger.ts`, `db.ts` (MongoDB connection, replica-set check, `runInTransaction`), `redis.ts` (Redis client, rate-limit store)                                                                                                                                                                                                                        |
| `models/`      | Mongoose models: `user`, `session` (refresh tokens), `auth-token` (email links), `seller`, `audit-log`, `store`, `product`, `cart`, `checkout`, `order`, `inventory-reservation`, `booking`, `booking-slot`, `coupon`, `commission-rule`, `outbox-event`, `payment`, `payment-attempt`, `refund`, `webhook-event`, `ledger-account`, `ledger-journal`, `ledger-entry` (append-only), `seller-balance` |
| `services/`    | Business logic: `health`, `auth` (passwords, tokens, sessions, email links), `user` (admin user management), `seller` (onboarding), `audit`, `email` (nodemailer or log fallback), `store`, `product` (catalogue, stock, slots, moderation), `cart` (server-side pricing), `storage` (Cloudinary or a 503 stub), `checkout` (quote, holds, expiry), `order`, `coupon`, `commission`                   |
| `controllers/` | Read the request, call a service, send the response. No business logic.                                                                                                                                                                                                                                                                                                                               |
| `routes/`      | Express routers that map URLs to controllers                                                                                                                                                                                                                                                                                                                                                          |
| `middlewares/` | `request.middleware.ts` (request id, HTTP logging), `security.middleware.ts` (helmet, CORS, rate limit, JSON-only), `auth.middleware.ts` (`requireAuth`, `requirePermission`, `requireRole`, `requireCsrfHeader`), `upload.middleware.ts` (multer, one file, size limit), `error.middleware.ts` (404 + error handler)                                                                                 |
| `jobs/`        | BullMQ queues and workers (`checkout-expiry.job.ts`, `webhook.job.ts`, `refund.job.ts`, `ledger.job.ts`)                                                                                                                                                                                                                                                                                              |
| `scripts/`     | One-off CLI scripts run on the server (`create-super-admin.ts`)                                                                                                                                                                                                                                                                                                                                       |
| `utils/`       | `errors.ts`, `response.ts`, `money.ts`, `validation.ts` (common Zod schemas, slugs, `validateRequest`), `availability.ts` (pure slot generation with time zones), `pricing.ts` (pure checkout maths: GST split, discounts, commission)                                                                                                                                                                |

## HTTP request pipeline

Order matters and is fixed in `src/app.ts`:

1. `requestId`: accept a safe `X-Request-Id` or mint a UUID, and echo it on the response.
2. `httpLogger`: pino-http, minimal serializers (method, path without query string, status). Health probes are not logged.
3. `helmet`: strict CSP (`default-src 'none'`), HSTS, nosniff, etc.
4. `cors`: explicit origin allowlist, credentials allowed.
5. **Health routes**: not rate-limited, no body parsing.
6. `rateLimiter`: per-IP, Redis-backed, fails open on store errors.
7. _(Phase 7)_ **raw-body webhook routes**: before JSON parsing, so HMAC signatures can be verified over the exact bytes.
8. **Upload routes** (`upload.routes.ts`): multipart endpoints (store logo, product images, digital files). Mounted here so `requireJson` does not reject them; each one runs `requireAuth` and `requirePermission` before multer reads the body.
9. `requireJson` + `express.json({ limit })`: 415 for non-JSON bodies, 413 over the limit.
10. `cookieParser` (only the refresh-token cookie is read), then feature routers under `/api/v1`: `/auth` (with a stricter per-route auth rate limiter on credential endpoints), `/users`, `/sellers`, `/stores`, `/products`, `/cart`, `/checkout`, `/orders`, `/coupons`, `/commissions`, `/admin`. Protected routers start with `requireAuth`, then `requirePermission(...)` per route.
11. `notFoundHandler` → `errorHandler`: single place that shapes error responses.

Express 5 forwards rejected promises from async handlers to the error handler, so handlers need no try/catch.

### Marketplace dependencies

Store, product, upload and admin routers receive `MarketplaceDeps { config, logger, storage }` from `createApp`. `storage` is a `FileStorage` (Cloudinary in the real server, an in-memory fake in tests, passed via `createApp({ storage })`). Without Cloudinary settings outside production, the server still starts and only uploads answer `503`.

### Checkout flow and background jobs

`POST /checkout` → `checkout.controller` → `checkout.service.createCheckout`, which inside one `runInTransaction`:

1. cancels the user's open checkout (giving its holds back),
2. loads and re-prices the cart (`cart.service.loadPricedCart`, the same code the cart page uses) and builds one quote per store with `utils/pricing.ts`,
3. takes one coupon use, holds stock (`products` + `inventoryReservations`) and slot places (`bookingSlots` + `bookings`) with conditional updates,
4. writes the orders, the checkout and a `checkout.created` outbox event.

Mongoose re-runs the whole function on a transient write conflict, so it creates all ids and times inside. After the commit, and outside the transaction, it asks the queue to expire the checkout at `expiresAt`. If Redis is down this only logs a warning.

Expiry runs in BullMQ (`jobs/checkout-expiry.job.ts`): a delayed `expire` job per checkout plus a `sweep` job every minute. By default the worker runs inside the API process (`RUN_WORKERS=true`, started in `server.ts`); set it to `false` to run workers elsewhere later. Expiring is safe to repeat, and reading a checkout past its time expires it on the spot, so nothing depends on the job running exactly on time.

`createApp` receives `scheduleCheckoutExpiry` (the real queue in `server.ts`, a recorder in tests, a no-op if left out).

### Payments (Phase 5)

The only interface in the codebase: `PaymentProvider` (`services/providers/payment-provider.ts`). `razorpay.provider.ts` implements it over Razorpay's REST API with `fetch` (no SDK) and turns every reply into common types. Errors are `REJECTED` (the provider said no) or `UNCERTAIN` (timeout, network, 5xx, 429, unknown status), and `UNCERTAIN` is never read as a failure. `createApp` takes fakes in tests (Phase 6 made this a list, see below).

`payment.service.ts`:

1. **start**: one `Payment` per checkout, then one Razorpay order (claimed first so two requests cannot create two), created with **manual capture**.
2. **verify**: check the signature, then fetch the payment from Razorpay (the browser is never trusted for the outcome) and `settle` it.
3. **settle → captureAndFulfil**: lock the checkout to this provider payment (transaction), call capture outside any transaction, then `fulfil` in one transaction: payment `CAPTURED`, checkout and orders `PAID`, holds confirmed, bookings confirmed, download grants, bought lines removed from the cart, `payment.captured` outbox event. A capture timeout keeps the lock; a refused capture releases it.
4. **reconcile**: fetch every payment of the Razorpay order and settle each (successes first). Used by the customer, admins and the expiry worker.

The expiry worker now calls `expireDueCheckout`: if a payment was started it reconciles first, so a customer who paid but whose browser never came back still gets their order. If Razorpay cannot be reached the checkout still expires, which is safe because nothing is captured for a closed checkout and Razorpay releases uncaptured authorisations by itself.

### Payment orchestration (Phase 6)

`PaymentProvider` now has two adapters, `razorpay.provider.ts` and `stripe.provider.ts` (REST over `fetch`, form-encoded, pinned `Stripe-Version`, `Idempotency-Key` on every create/capture/refund). Each declares its **capabilities** (currencies, methods, can it cancel an order, does the browser need a client secret). `createApp({ paymentProviders })` takes a list (fakes in tests; `[]` turns payments off); `server.ts` builds it with `createPaymentProviders(config)` from the keys that are set.

- **Health**: `buildPaymentDeps` wraps every adapter with `withHealthTracking`, which records each call in `paymentProviderConfigs.health` (only `UNCERTAIN` errors count; any success resets). After `PROVIDER_FAILURE_THRESHOLD` failures the provider is skipped for new orders for `PROVIDER_COOLDOWN_SECONDS`.
- **Routing**: `utils/payment-routing.ts` is a pure function (`routePayment`) over candidates built from the stored config ∩ capabilities ∩ health. It is only used for a payment with no order yet, or inside `switchPaymentProvider`.
- **Fallback**: `switchPaymentProvider` (see the API spec) never moves a payment unless the old provider has answered and shows nothing in flight; an `UNCERTAIN` answer means "wait", never "try elsewhere".
- **Idempotency**: `middlewares/idempotency.middleware.ts` + `services/idempotency.service.ts`; stores the first final answer before sending it, frees the key on `5xx`/`409`/`429`.
- **Recovery**: the checkout-expiry queue also runs a `reconcile-payments` job every 2 minutes (`reconcileStuckPayments`).

### Webhooks and refunds (Phase 7)

- **Webhooks** ([webhook-flow.md](webhook-flow.md)): `POST /webhooks/:provider` is mounted in `app.ts` before `express.json()` and the rate limiter (raw body). The adapter checks the signature (`parseWebhook`, part of `PaymentProvider`), `webhook.service` saves the event to the `webhookEvents` inbox and queues it, and `jobs/webhook.job.ts` processes it by calling the same `reconcilePayment` / `syncRefund` code as everything else. Events are triggers, never the source of truth.
- **Refunds** ([refund-engine.md](refund-engine.md)): `refund.service` (request → approve → send → succeed/fail), amounts reserved on the order with a conditional `$inc`, provider calls outside transactions, success applied in one transaction (order, payment, downloads, stock, outbox). `jobs/refund.job.ts` re-sends, re-checks and creates recovery refunds every 2 minutes. `PaymentProvider` gained `fetchPaymentRefunds` (find a refund by our receipt after a lost reply).
- `server.ts` now runs three queues and workers: `checkout-expiry`, `webhooks`, `refunds` (all inside the API process when `RUN_WORKERS=true`). `createApp({ enqueueWebhook })` takes a fake in tests.

### Ledger (Phase 8)

- **Ledger** ([ledger-design.md](ledger-design.md)): the payment and refund services don't post to the ledger themselves. They already write outbox events in their own transactions; `jobs/ledger.job.ts` runs `publishOutbox` every 5 seconds, which turns each event into journals and marks it `PUBLISHED` in one transaction. So a crash between "money moved" and "money booked" can't lose a booking, and a second delivery can't double it (unique journal key).
- The rules (balance, sides, the journals for a capture, refund, fee, late payment) are pure functions in `utils/ledger.ts`; the split of a refund is `utils/refund-split.ts`. `ledger.service.ts` does the I/O.
- `sellerBalances` is a read model updated in the posting transaction and rebuildable from the entries.
- `ProviderPayment` gained `feePaise` (Razorpay `fee`, Stripe expanded `balance_transaction`), carried in the `payment.captured` outbox event.
- `server.ts` now runs four queues and workers: `checkout-expiry`, `webhooks`, `refunds`, `ledger`.

### Settlements and reconciliation (Phase 9)

- **Payouts** ([settlement-engine.md](settlement-engine.md)): `settlement.service` reads what each seller is owed from the ledger (`SELLER_PAYABLE`), plans a batch with the pure rules in `utils/settlement.ts`, writes the batch and its transfers in one transaction, then sends each transfer over a rail outside any transaction. Every transfer status move is a conditional update booked with its journal in the same transaction (`bookJournals`).
- **Rails:** the payout simulator (`services/payout-simulator.ts`, records in `simulatedTransfers`) or Razorpay Route (`createTransfer` / `fetchTransfer` / `listTransfers` on `PaymentProvider`; Stripe refuses them). The settlement service treats both alike.
- **Reconciliation** ([reconciliation.md](reconciliation.md)): `reconciliation.service` gathers our payments, refunds and transfers for a window and the providers' records (API reads plus the settlement report, `fetchSettlementItems`). The pure `utils/reconciliation.ts` decides what does not match, and each finding becomes an item. "Reprocess" reuses the normal idempotent code (`reconcilePayment`, `syncRefundNow`, `syncTransfer`, `publishOutbox`, `bookMissingFee`).
- `server.ts` now runs five queues and workers: `checkout-expiry`, `webhooks`, `refunds`, `ledger`, `settlements`. The `settlements` queue has three schedulers: `settle` (weekly), `verify` (every 2 minutes), `reconcile` (daily).

### Production hardening (Phase 10)

- **Operations status** (`services/system.service.ts`): one function reads every backlog that should stay near zero (outbox, webhooks, refunds, payouts, reconciliation, provider circuits, BullMQ failed jobs). It serves `GET /admin/system-status`, and `server.ts` runs it every 5 minutes as a watchdog that logs one `warn` line when a check fails. `createApp({ queueStats })` takes the queue reader, so tests pass a fake.
- **Indexes:** `scripts/sync-indexes.ts` imports every model file and builds their indexes, since production doesn't build them on start-up.
- **Config guard rails:** `config/env.ts` refuses production starts with settings meant for a laptop (see security.md, Phase 10).
- **Load tests** (`load-tests/`, k6 + a TypeScript seed): [load-testing.md](load-testing.md).
- **Deployment:** `backend/render.yaml` (Render Blueprint), Dockerfile `HEALTHCHECK`, [deployment.md](deployment.md).

### Bookings, notifications and analytics

- **Bookings** ([bookings.md](bookings.md)): `booking.service` handles cancel, reschedule, complete and no-show, with pure rules in `utils/booking.ts`. A cancellation frees the slot and creates the line's refund in one transaction (`createBookingRefund` in `refund.service`), then sends it to the provider after the commit. The `complete-bookings` scheduler on the checkout-expiry queue completes what nobody marked.
- **Notifications** ([notifications.md](notifications.md)): a second consumer of the outbox, next to the ledger publisher, with its own `notifiedAt`. `jobs/notification.job.ts` (sixth queue) turns events into notifications every 10 s and sends emails every 30 s. Payouts and seller decisions now write outbox events too.
- **Analytics** ([analytics.md](analytics.md)): read-only aggregations in `analytics.service`, with bucketing and rates in `utils/analytics.ts`.

## Repository layout: two independent apps

The repository root contains only `backend/` and `frontend/`. Each has its own `package.json`, lockfile, `node_modules`, TypeScript, ESLint and Prettier config, and is installed, run, tested and deployed from its own folder. **Nothing is shared at build time.**

The contract between them is the HTTP API documented in [api-specification.md](api-specification.md). The frontend keeps its own copy of the response shapes it consumes (`frontend/types/api.ts`). When an API response changes, update the spec and that file together.

## Architectural decisions and deviations from the initial brief

| Decision                                | Reason                                                                                                                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript **6.0**, not 7.x             | `typescript-eslint` and `eslint-config-next` support `<6.1` only.                                                                                                                            |
| ESLint **9.39**, not 10                 | `eslint-plugin-react` / `eslint-plugin-import` (used by `eslint-config-next`) do not support ESLint 10 yet. ESLint 9 is end-of-life upstream: upgrade when the plugins catch up.             |
| ioredis **5.x**                         | BullMQ 6 depends on ioredis 5; one major version avoids two incompatible clients.                                                                                                            |
| Compose host ports 27018 / 6380         | Avoid collisions with locally installed MongoDB/Redis on default ports.                                                                                                                      |
| `mongoose.connect` (default connection) | Simple: models in `models/` register on the global `mongoose` and are imported directly.                                                                                                     |
| `mongoose.set("sanitizeFilter", true)`  | Defence-in-depth against query-selector injection. Consequence: repositories must wrap operator objects they build in `mongoose.trusted(...)`. See [database-design.md](database-design.md). |
| Two standalone apps, no shared packages | Keeps each app simple to install, run and deploy (Vercel for the web app, a container for the API). The cost is a small hand-maintained copy of API response types in the frontend.          |
