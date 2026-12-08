# PayFlow API

Express 5 + TypeScript monolith with a flat MVC layout (routes → controllers → services → models). It uses MongoDB (replica set, for transactions), Redis and BullMQ.

## Run

```bash
npm install
npm run infra:up              # MongoDB rs0 on 127.0.0.1:27018, Redis on 127.0.0.1:6380
cp .env.example .env          # then set JWT_ACCESS_SECRET (and SMTP_* to send real email)
npm run dev                   # http://localhost:4000/api/v1/health/ready

# first super admin (the API never creates one)
SUPER_ADMIN_EMAIL=you@example.com SUPER_ADMIN_PASSWORD='a-long-password' npm run create-super-admin
```

Without `SMTP_HOST`, verification and password-reset emails are written to the log (look for `Email not sent`) so you can open the links locally.

Run the API itself in Docker as well: `docker compose up -d --build`.

## Commands

| Command                                           | What it does                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run dev`                                     | Start with `tsx watch`, loading `.env`                                                                 |
| `npm run build` / `start`                         | Compile to `dist/` / run the compiled server                                                           |
| `npm run typecheck`                               | Strict TypeScript (source + tests)                                                                     |
| `npm run lint`                                    | Type-aware ESLint                                                                                      |
| `npm run format`                                  | Prettier                                                                                               |
| `npm test`                                        | Unit + integration tests                                                                               |
| `npm run test:unit`                               | Fast tests, no infrastructure needed                                                                   |
| `npm run test:integration`                        | Real MongoDB replica set (+ Redis when `TEST_REDIS_URL` is set)                                        |
| `npm run test:sandbox`                            | Real Razorpay test mode, needs `RAZORPAY_TEST_KEY_ID`/`_SECRET` (skipped otherwise)                    |
| `npm run infra:up / down`                         | Start / stop MongoDB and Redis containers                                                              |
| `npm run create-super-admin`                      | Create (or promote) a super admin from `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`, `SUPER_ADMIN_NAME` |
| `npm run db:indexes`                              | Build every model's indexes (production runs with `MONGODB_AUTO_INDEX=false`); never drops one         |
| `npm run check`                                   | Everything CI would run: format check, typecheck, lint, tests, build                                   |
| `npm run test:coverage`                           | Tests with coverage; fails under the thresholds in `vitest.config.ts`                                  |
| `npm run load:seed` / `load:browse` / `load:race` | k6 load tests, see [docs/load-testing.md](docs/load-testing.md)                                        |

Integration tests start an in-process replica set (`mongodb-memory-server`, which downloads `mongod` on first run). To use the Compose services instead:

```bash
TEST_MONGODB_URI="mongodb://127.0.0.1:27018/?directConnection=true" \
TEST_REDIS_URL="redis://127.0.0.1:6380" \
npm run test:integration
```

## Environment

See [.env.example](.env.example). Every variable is validated at startup.

| Variable                                             | Required | Default                            | Notes                                            |
| ---------------------------------------------------- | -------- | ---------------------------------- | ------------------------------------------------ |
| `MONGODB_URI`                                        | yes      | –                                  | Must point at a **replica set**                  |
| `REDIS_URL`                                          | yes      | –                                  |                                                  |
| `NODE_ENV`                                           | no       | `development`                      | `development` \| `test` \| `production`          |
| `PORT` / `HOST`                                      | no       | `4000` / `0.0.0.0`                 |                                                  |
| `CORS_ORIGINS`                                       | no       | `http://localhost:3000`            | Comma-separated bare origins; `*` is rejected    |
| `TRUST_PROXY`                                        | **prod** | `0` outside prod                   | Proxy hops to trust for client IP (Render: `1`)  |
| `REQUEST_BODY_LIMIT`                                 | no       | `100kb`                            |                                                  |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX`            | no       | `60000` / `300`                    | Per-IP global limit                              |
| `MONGODB_AUTO_INDEX`                                 | no       | `true` outside prod                |                                                  |
| `LOG_LEVEL`                                          | no       | by env                             | `debug` dev, `info` prod, `silent` test          |
| `HEALTH_CHECK_TIMEOUT_MS`                            | no       | `2000`                             |                                                  |
| `SHUTDOWN_TIMEOUT_MS`                                | no       | `10000`                            |                                                  |
| `JWT_ACCESS_SECRET`                                  | **yes**  | –                                  | ≥32 chars, signs access tokens                   |
| `JWT_ISSUER`                                         | no       | `payflow-api`                      |                                                  |
| `ACCESS_TOKEN_TTL_SECONDS`                           | no       | `900`                              | 60–3600                                          |
| `REFRESH_TOKEN_TTL_DAYS`                             | no       | `30`                               | 1–90                                             |
| `REFRESH_COOKIE_SAME_SITE`                           | no       | `strict`                           | `none` for cross-site deploys (needs Secure)     |
| `REFRESH_COOKIE_SECURE`                              | no       | `true` in prod                     |                                                  |
| `AUTH_RATE_LIMIT_WINDOW_MS` / `AUTH_RATE_LIMIT_MAX`  | no       | `900000` / `20`                    | Per-IP limit on credential/email endpoints       |
| `FRONTEND_URL`                                       | no       | `http://localhost:3000`            | Base of links in emails                          |
| `SMTP_HOST`                                          | **prod** | –                                  | Unset in dev/test → emails are logged            |
| `SMTP_PORT` / `SMTP_SECURE`                          | no       | `587` / `true` on 465              |                                                  |
| `SMTP_USER` / `SMTP_PASS`                            | no       | –                                  |                                                  |
| `EMAIL_FROM`                                         | no       | `PayFlow <no-reply@payflow.local>` |                                                  |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | **prod** | –                                  | All three or none; unset → uploads answer 503    |
| `CLOUDINARY_FOLDER`                                  | no       | `payflow`                          | Prefix for every stored file                     |
| `UPLOAD_IMAGE_MAX_BYTES` / `UPLOAD_FILE_MAX_BYTES`   | no       | `5242880` / `10485760`             | Images / digital product files                   |
| `DOWNLOAD_URL_TTL_SECONDS`                           | no       | `300`                              | 30–3600, signed download link lifetime           |
| `CHECKOUT_TTL_MINUTES`                               | no       | `15`                               | 5–60, how long stock and slots stay held         |
| `DEFAULT_COMMISSION_BPS`                             | no       | `1000`                             | 0–5000, commission when no admin rule matches    |
| `RUN_WORKERS`                                        | no       | `true`                             | Run BullMQ job workers inside the API process    |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`            | **prod** | –                                  | Both or none; unset → payments answer 503        |
| `PAYMENT_PROVIDER_TIMEOUT_MS`                        | no       | `10000`                            | 1000–60000; a timeout is "unknown", not "failed" |
| `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY`       | no       | –                                  | Both or none, same mode; unset → Razorpay only   |
| `PROVIDER_FAILURE_THRESHOLD`                         | no       | `5`                                | 1–100 timeouts in a row → provider marked down   |
| `PROVIDER_COOLDOWN_SECONDS`                          | no       | `60`                               | 5–3600, how long a down provider is skipped      |
| `IDEMPOTENCY_TTL_HOURS`                              | no       | `24`                               | 1–168, how long Idempotency-Keys are kept        |
| `RAZORPAY_WEBHOOK_SECRET` / `STRIPE_WEBHOOK_SECRET`  | no       | –                                  | Unset → that webhook endpoint answers 503        |
| `REFUND_WINDOW_DAYS`                                 | no       | `30`                               | 1–365, days a customer can ask for a refund      |
| `SETTLEMENT_PROVIDER`                                | no       | `SIMULATOR`                        | `RAZORPAY_ROUTE` pays sellers for real           |
| `SETTLEMENT_MIN_PAYOUT_PAISE`                        | no       | `50000`                            | Smaller amounts roll over                        |
| `SETTLEMENT_SCHEDULE` / `SETTLEMENT_TIMEZONE`        | no       | `0 6 * * 1` / `Asia/Kolkata`       | Payout batch cron and its time zone              |
| `SETTLEMENT_SIMULATOR_SETTLE_SECONDS`                | no       | `60`                               | Simulator: processed → settled                   |
| `RECONCILIATION_SCHEDULE`                            | no       | `30 2 * * *`                       | Daily reconciliation cron                        |
| `BOOKING_CANCEL_CUTOFF_HOURS`                        | no       | `24`                               | Customer cancel / reschedule cutoff              |
| `BOOKING_MAX_RESCHEDULES`                            | no       | `2`                                | Customer moves per booking                       |
| `BOOKING_AUTO_COMPLETE_HOURS`                        | no       | `48`                               | Unmarked bookings completed after they end       |

## Layout

```text
src/
  config/        env, constants, logger, MongoDB (db.ts), Redis (redis.ts)
  models/        Mongoose models: users, sellers, catalogue, cart, checkout, orders, holds, coupons, commissions, payments, download grants
  services/      business logic (providers/: PaymentProvider interface + Razorpay and Stripe adapters; refunds; webhook inbox; ledger)
  controllers/   request handlers
  routes/        Express routers
  middlewares/   request id + logging, security + rate limit, auth (requireAuth/permissions), idempotency, uploads, errors
  jobs/          BullMQ queues and workers (checkout expiry + stuck payments, webhooks, refunds, ledger outbox publisher, settlements + reconciliation, notifications)
  scripts/       one-off CLI scripts (create-super-admin, sync-indexes)
  utils/         errors, responses, money, validation schemas, slot generation, checkout pricing, payment state machine, gateway routing, refund split, double-entry ledger rules
  types/         API types, Express augmentation
  app.ts         createApp(options): builds the Express app, no I/O
  server.ts      connects MongoDB/Redis, starts the server, graceful shutdown
tests/           unit/, integration/ and sandbox/ (real Razorpay test mode, opt-in)
load-tests/      k6 scripts and their seed
docker/          MongoDB replica-set bootstrap
render.yaml      Render Blueprint (production)
docs/            architecture, database, API, security, deployment, progress
```

## Docs

[Architecture](docs/architecture.md) · [Database design](docs/database-design.md) · [API specification](docs/api-specification.md) · [Payment lifecycle](docs/payment-lifecycle.md) · [Payment orchestration](docs/payment-orchestration.md) · [Idempotency](docs/idempotency.md) · [Webhook flow](docs/webhook-flow.md) · [Refund engine](docs/refund-engine.md) · [Ledger design](docs/ledger-design.md) · [Settlement engine](docs/settlement-engine.md) · [Reconciliation](docs/reconciliation.md) · [Bookings](docs/bookings.md) · [Notifications](docs/notifications.md) · [Analytics](docs/analytics.md) · [Security](docs/security.md) · [Deployment](docs/deployment.md) · [Load testing](docs/load-testing.md) · [Progress](docs/implementation-progress.md)
