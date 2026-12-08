# Implementation progress

> **Correction (2026-12-07):** the Phase 1 section below is the original record. Since then the code was restructured to the flat MVC layout (`routes → controllers → services → models`, plain functions, global `mongoose.connect`) and **Sentry was removed** (commit `97705cd`). Paths such as `apps/backend`, `instrument.ts`, `ErrorReporter`, `TransactionRunner` and "functional DI" no longer apply. See `architecture.md` for the current structure.

## Bookings, notifications and analytics ✅ (2026-12-08)

The three backend groups left after Phase 10 (master prompt features 8, 23, 24 and the `/bookings`, `/notifications`, `/analytics` endpoint groups).

### Completed tasks

- **Bookings** ([bookings.md](bookings.md)):
  - Customer cancel and reschedule up to `BOOKING_CANCEL_CUTOFF_HOURS` (24) before the start; at most `BOOKING_MAX_RESCHEDULES` (2) moves.
  - Seller and admin cancel and reschedule until the end; complete once started, no-show once ended.
  - **A cancellation frees the place and refunds the line in one transaction** (`createBookingRefund`, reason `BOOKING_CANCELLED`). The refund is sent after the commit, and the refund job finishes it if the provider doesn't answer.
  - Reschedules take the new place with the same conditional counter as checkout (never overbooked) and keep a history.
  - The `complete-bookings` job completes what nobody marked, 48 h after the end.
  - Bookings now link to their order line (`orderItemId`). Lists for customers, sellers and admins.
- **Notifications** ([notifications.md](notifications.md)):
  - A second consumer of the outbox (its own `notifiedAt`), so nothing that moved money is missed and email problems can't affect payments.
  - 11 types: orders, refunds, bookings, payouts, seller decisions. In-app list, unread count, read one or all.
  - Emails with claim-based sending, retries after 1/2/4/8 minutes, `FAILED` after 5, and a per-user opt-out (`notifyByEmail`).
  - Payouts (`payout.processed` / `payout.failed`, in the transfer's transaction) and seller approval or rejection now write outbox events.
  - New `notifications` queue (dispatch every 10 s, email every 30 s). Two new system-status checks.
- **Analytics** ([analytics.md](analytics.md)):
  - `GET /analytics/seller` (own data) and `GET /analytics/platform` (admins).
  - Gross, refunded, net, commission net of reversals, seller earnings, average order, refund rate.
  - Gap-free day / week / month series in the platform time zone; top products and sellers; booking rates.
  - Payment success by provider and method; growth; payouts. One currency per report.
- **Config:** `BOOKING_CANCEL_CUTOFF_HOURS`, `BOOKING_MAX_RESCHEDULES`, `BOOKING_AUTO_COMPLETE_HOURS` (`.env.example`, Compose, README).
- **Permissions:** `bookings:read-own` (customer, seller), `bookings:manage-own` (seller), `bookings:manage` (admin), `notifications:read-own` (all), `analytics:read-own` (seller), `analytics:read-all` (admin).
- **Docs:**
  - new `bookings.md`, `notifications.md`, `analytics.md`
  - API spec sections; the "planned groups" list is replaced (entitlements stay under `/orders`, routing under `/payment-providers`)
  - database design, architecture, security, deployment
  - `frontend/types/api.ts`

### Files

- Created:
  - `src/services/{booking,notification,analytics}.service.ts`
  - `src/controllers/{booking,notification,analytics}.controller.ts`
  - `src/routes/{booking,notification,analytics}.routes.ts`
  - `src/utils/{booking,notifications,analytics}.ts`
  - `src/models/notification.model.ts`, `src/jobs/notification.job.ts`
  - `tests/integration/{bookings,notifications,analytics}.test.ts`
  - `tests/unit/bookings-notifications-analytics.test.ts`
  - the three docs
- Modified:
  - `src/config/{constants,env}.ts`
  - `src/models/{booking,user,outbox-event}.model.ts`
  - `src/services/{checkout,refund,settlement,seller,system}.service.ts`
  - `src/jobs/checkout-expiry.job.ts`, `src/app.ts`, `src/server.ts`
  - `tests/helpers/paid-order.ts`, `tests/integration/settlements.test.ts`
  - docs, `.env.example`, `docker-compose.yml`, README, `frontend/types/api.ts`

### Tests executed (2026-12-08)

| Check                                                             | Result                                                                           |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `TEST_REDIS_URL=redis://127.0.0.1:6380/1 npm run check` (backend) | ✅ exit 0: format, typecheck, lint, 437 passed, build; coverage 88.4% statements |
| Full suite, verbose                                               | ✅ 437 passed, 3 skipped (sandbox), 37 files                                     |
| Frontend `tsc --noEmit`, `eslint types/api.ts`                    | ✅                                                                               |

New tests: 29 in total.

- **Unit (11):** booking rules, refund amount, notification wording and formatting, analytics buckets and rates, permissions.
- **Integration, bookings (7).**
- **Integration, notifications (7).**
- **Integration, analytics (4):** expected numbers worked out by hand.
- Two payout-event assertions were added to `settlements.test.ts`.

One earlier full run had the 9 reconciliation tests fail together. The first test stalled for 21 s while the machine was busy, so its run was still `RUNNING` when the next tests started (409, "already running"). The file passed alone and in the next two full runs (227/227 integration, then 437/437). It is a load-timing effect in the test, not in the code, but it is noted here in case it shows up again.

### Known issues / next

- Bookings: no customer-facing "request a reschedule" flow for inside the cutoff; it goes through the store. A seller's reschedule doesn't ask the customer to accept.
- Notifications: email only (no SMS or push). Wording is English only.
- Analytics aggregates live on each request (fine for now; see analytics.md for when to cache).
- **The frontend is the remaining large piece:** marketplace, checkout and the customer, seller and admin dashboards. Every API they need now exists, and the types are in `frontend/types/api.ts`.

## Phase 10: Production hardening ✅ (2026-12-08)

Decisions taken at the start of the phase: **no CI** (the repository root stays `backend/` + `frontend/`; each app has `npm run check` instead), **Render** for the API, **k6** for load testing.

### Completed tasks

- **Security review:** an independent read of every route, service and config path. No critical issues; five real ones, all fixed and tested (details in [security.md](security.md#security-review-findings-and-fixes)):
  1. Digital `accessDays` was never enforced. Download grants now expire.
  2. `TRUST_PROXY=0` behind Render made every client share one rate-limit bucket. Production now refuses to start without it, and also refuses `http` CORS and frontend URLs for real hosts and insecure cookies.
  3. The Stripe client secret was stored in idempotency answers. It is now stored as null.
  4. The public readiness check leaked internal hostnames. Reasons now go only to the log.
  5. Uploads were read before the ownership check. Ownership is now checked first.
  - `npm audit --omit=dev`: 0 vulnerabilities in both apps.
- **Production indexes:** `scripts/sync-indexes.ts` (`npm run db:indexes`, Render `preDeployCommand`). Production ran with `MONGODB_AUTO_INDEX=false`, but nothing built the indexes, so a fresh production database would have lacked the unique indexes that stop duplicate money operations. The script creates collections and indexes, and only reports extra indexes, never drops them.
- **Docker / deployment:**
  - `render.yaml` Blueprint (API + Key Value Redis, secrets as `sync: false`, generated JWT secret, cross-site cookie settings, pre-deploy index build)
  - Dockerfile `HEALTHCHECK`
  - Compose passes the Phase 9 variables, `RUN_WORKERS` and `TRUST_PROXY`
  - `.dockerignore` keeps load tests out of the image
  - [deployment.md](deployment.md) has first-deploy, every-deploy, rollback and scaling steps, plus the [ledger database role](security.md#ledger-database-role) for Atlas.
- **Monitoring (Pino-based, no external tracker):** `GET /admin/system-status` (`system:monitor`) covers outbox, webhooks, refunds, payouts, reconciliation, provider circuits and BullMQ failed jobs. A watchdog logs `Operations check failed` every 5 minutes while any check fails; alert on it.
- **Load testing** ([load-testing.md](load-testing.md)): k6 `browse.js` (catalogue) and `checkout-race.js` (100 customers, 10 lamps), with a TypeScript seed.
  - **No overselling:** exactly 10 checkouts, 90 clean `409`s, 0 errors.
  - Catalogue p95 of 125–155 ms at 100 shoppers.
  - Findings documented: Argon2 login capacity (~12–13 logins/s per 4 cores) and single-SKU transaction contention.
- **Tests:**
  - coverage measured and locked in with thresholds (`npm run test:coverage`)
  - a timing race in the checkout-expiry job test fixed (it counted the worker's own repeating sweep jobs)
  - `npm run check` in both apps.
- **Docs:**
  - new `load-testing.md`
  - updated deployment, security, architecture, API spec (system status, readiness), database design, idempotency
  - both READMEs
  - `frontend/types/api.ts`

### Files

- Created:
  - `src/services/system.service.ts`
  - `src/scripts/sync-indexes.ts`
  - `render.yaml`
  - `load-tests/{seed.ts,browse.js,checkout-race.js}`
  - `tests/integration/{system-status,downloads}.test.ts`
  - `docs/load-testing.md`
- Modified:
  - `src/server.ts`, `src/app.ts`
  - `src/config/{env,constants}.ts`
  - `src/controllers/{admin,health}.controller.ts`
  - `src/routes/{admin,upload}.routes.ts`
  - `src/middlewares/idempotency.middleware.ts`
  - `src/models/download-grant.model.ts`
  - `src/services/{payment,order,product}.service.ts`
  - `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `.gitignore`
  - `package.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`
  - tests: `unit/{config,health}.test.ts`, `integration/{catalog,payment-orchestration,checkout-expiry-job}.test.ts`
  - docs, READMEs
  - `frontend/package.json` (`check`), `frontend/types/api.ts`

### Tests executed (2026-12-08)

| Check                                                                              | Result                                                                                                                                                      |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend `npm run check` (format, typecheck, lint, tests with Redis, build)         | ✅ exit 0: 408 passed, 3 skipped                                                                                                                            |
| `TEST_REDIS_URL=redis://127.0.0.1:6380/1 npx vitest run --coverage`                | ✅ 408 passed, 3 skipped (sandbox); statements 88.1%, branches 75.1%, functions 88.9%, lines 91.5% (CLI scripts excluded); thresholds 85 / 72 / 85 / 88 met |
| Frontend `npm run check` (format, typecheck, lint, build)                          | ✅                                                                                                                                                          |
| `docker build` of the backend image                                                | ✅                                                                                                                                                          |
| `sync-indexes` from source and from `dist/` against the Compose MongoDB            | ✅ 32 models, 0 extra indexes; throwaway database dropped                                                                                                   |
| k6 `browse.js` (100 VUs) and `checkout-race.js` (race, high stock, spread, single) | ✅ thresholds met (results in load-testing.md); load database dropped                                                                                       |

### Known issues / next

- **Not deployed from here:** the Render Blueprint, Atlas role and Vercel setup are written and checked locally (compose config, image build, index script) but have not been applied to a real Render account.
- **Load numbers are from one laptop.** Re-run against staging.
- **Single-SKU flash sales serialize on one document:** correct, but slow under a burst. Options are in load-testing.md.
- **Razorpay Route** still needs Razorpay to activate it before real payouts.
- **Not in the backend yet:** notifications, analytics, `/bookings` (cancel / reschedule / complete), `/entitlements` as its own group.
- **Frontend:** only the landing and status pages exist. The marketplace, checkout and the customer, seller and admin dashboards (master prompt section 17) are the next big piece of work.

**Next recommended milestone:** the frontend (marketplace, checkout and dashboards), then the remaining backend groups (notifications, analytics, bookings).

## Phase 9: Settlements and reconciliation ✅ (2026-12-08)

### Completed tasks

- **Seller earnings from the ledger** ([settlement-engine.md](settlement-engine.md)): `SELLER_PAYABLE` split per currency into pending (refund window), in transit, held, available and deficit. Pure rules in `utils/settlement.ts`. `GET /earnings` shows the payout parts and `paidOutPaise`.
- **Settlement batches:** weekly job (`SETTLEMENT_SCHEDULE`) or admin `POST /settlements` (`Idempotency-Key` required). Minimum payout threshold, skip reasons per seller, batch and transfers written in one transaction, then sent outside it.
- **Transfers:** `CALCULATED → INITIATED → PROCESSED → SETTLED`, or `FAILED` / `REVERSED`. Conditional moves, each booked with its journal (`PAYOUT_INITIATED`, `PAYOUT_PROCESSED`, `PAYOUT_FAILED`, `PAYOUT_REVERSED`) in the same transaction. The seller payable only goes down at `PROCESSED`, so "calculated", "initiated", "processed" and "settled" stay distinct.
- **Rails:** an internal payout simulator (default; pays nobody, has its own records) and the Razorpay Route adapter (direct transfers to linked accounts, INR, found by receipt after a lost reply). Route needs activation by Razorpay, documented.
- **Failure handling:** no answer stays `INITIATED`; a lost reply is found by receipt; re-sent only when the rail clearly has nothing, at most 5 times; refusals and failures book `PAYOUT_FAILED` and the money is owed again; reversals book `PAYOUT_REVERSED`.
- **Admin operations:** preview, batches, transfers, sync, cancel unsent, per-seller view, payout account, hold and release. All audited.
- **Reconciliation** ([reconciliation.md](reconciliation.md)): payments, refunds, transfers and gateway settlement compared with the providers and the rail. Ten issue types, items to reprocess (reusing idempotent code) or resolve with a note, daily job plus manual runs, one run at a time, partial runs when a provider is down.
- **Fixes made while testing:**
  - `reconciliationRuns.errors` was a mongoose-reserved path (warning in every test run). It is stored as `failures`; the API still returns `errors`.
  - A settled transfer reversed later was never looked at again. An admin sync and the reconciliation reprocess now re-check `SETTLED`.
  - Reprocessing a fee item twice answered `409 different fee` although the fee was the same. It now answers "already booked".
  - A transfer found after a lost reply kept its old `NO_ANSWER` error. It is cleared once the rail answers.
  - Manual reconciliation runs are now audited with IP and request id.
- **Docs:** new `settlement-engine.md`, `reconciliation.md`. Updated API spec, database design, architecture, security, `.env.example` (settlement variables were missing), `frontend/types/api.ts`.

### Files

- Created:
  - `tests/unit/settlements.test.ts`
  - `tests/integration/{settlements,reconciliation}.test.ts`
  - `docs/{settlement-engine,reconciliation}.md`
- Modified:
  - `src/services/{settlement,reconciliation}.service.ts`
  - `src/models/reconciliation-run.model.ts`
  - `src/controllers/reconciliation.controller.ts`
  - docs, `.env.example`, `frontend/types/api.ts`
- Already in place from the previous session (committed in `97705cd`, now tested and documented): settlement and reconciliation models, services, controllers, routes, `jobs/settlement.job.ts`, `services/payout-simulator.ts`, Route functions in the Razorpay adapter.

### Tests executed (2026-12-08)

| Check                                                   | Result                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------- |
| `npm run format:check` / `typecheck` / `lint` / `build` | ✅ clean / 0 errors / 0 problems / ✅                               |
| `TEST_REDIS_URL=redis://127.0.0.1:6380/1 npm test`      | ✅ 399 passed, 3 skipped (sandbox, no Razorpay test keys), 30 files |
| Frontend `tsc --noEmit` and `eslint types/api.ts`       | ✅                                                                  |

New tests: 42 in total.

- **Unit (22):** earnings split, batch plan reasons, transfer transitions, batch status, time-zone day key, payout journals, every reconciliation issue, the Route adapter, permissions.
- **Integration, settlements (11):**
  - pending → paid with every journal and the integrity check
  - **duplicate settlement execution:** the scheduled job three times at once, concurrent manual batches, same-key replay
  - lost reply found by receipt
  - timeout → re-send → give up
  - refused and failed payouts owed again
  - reversal before and after settling
  - hold and release
  - permissions
  - Route with a linked account
  - unconfigured rail and cancel
- **Integration, reconciliation (9):**
  - a clean run
  - a missing journal fixed by reprocess
  - a fee found only in the report, booked once
  - unknown money resolved with a note
  - late gateway settlement
  - transfer mismatches and a reversal after settling
  - provider down
  - one run at a time and stale-run recovery
  - validation and permissions

### Known issues / next

- Razorpay Route can't be tested without an account with Route and direct transfers enabled. The adapter is unit tested against recorded request and response shapes only.
- Route `partially_reversed` is not mapped (reported by reconciliation for a person).
- Deferred: notifications, analytics, booking cancel/reschedule/complete.

**Next recommended milestone:** Phase 10, production hardening.

## Phase 8: Financial engine ✅ (2026-12-07)

### Completed tasks

- **Double-entry ledger** ([ledger-design.md](ledger-design.md)):
  - Chart of accounts: payment clearing, gateway clearing, settlement clearing, seller payable (one per seller), refund liabilities, tax liabilities, commission revenue, gateway fees, platform adjustments. Types `ASSET`, `LIABILITY`, `REVENUE`, `EXPENSE`.
  - `ledgerAccounts`, `ledgerJournals`, `ledgerEntries`: balances are always summed from the entries, never stored on the account.
  - Pure rules in `utils/ledger.ts` (`checkJournal`: balanced, positive whole paise, both sides, a seller on seller lines, ≤ 50 lines), unit tested like `money.ts`.
  - **Immutable:** journals, entries and accounts are append-only (`models/append-only.ts` blocks updates, deletes, replaces, bulk writes and re-saves). Corrections are reversal journals, at most one per journal.
  - **No duplicates:** unique journal key `<KIND>:<source id>`; every journal has a source (`sourceType`, `sourceId`, `eventId`).
- **Posting through the outbox** (your decision): `jobs/ledger.job.ts` runs `publishOutbox` every 5 s. Each event's journals and its `PUBLISHED` mark commit in one transaction. A failing event keeps `lastError`, is retried, and doesn't block the others. This is also the outbox publisher the earlier phases were waiting for.
  - `payment.captured` → `CAPTURE` (per order: clearing debit; seller payable, commission and GST credits) + `GATEWAY_FEE`.
  - `refund.succeeded` → `ORDER_REFUND` (each party gives back its share) or `RECOVERY_REFUND`.
  - `payment.refund_required` → `LATE_PAYMENT` (held as a refund liability) + `GATEWAY_FEE`.
  - Amounts are rebuilt from the immutable orders and refunds and checked against the event.
- **Commission engine and GST** (your decisions): the platform holds GST and bears the gateway fee. `sellerNetPaise` is now total − GST − commission. `splitRefund` gives back GST as well as commission with cumulative rounding (`taxReversalPaise` added to refunds).
- **Gateway fees:** `ProviderPayment.feePaise` from Razorpay `fee` and Stripe's expanded `balance_transaction` (same currency only), carried in the outbox payload.
- **Seller earnings:** `sellerBalances` projection updated in the posting transaction, with verify and rebuild (super admin, audited). `GET /earnings` and `/earnings/entries` for sellers, own data only.
- **Reports (admin):** accounts with balances, journals, entries, trial balance (optionally as of a date), commission per seller, integrity check.
- **Manual journals (super admin only, your decision):** adjustments and reversals, with a reason, `Idempotency-Key`, `postedBy` and an audit entry.
- **Permissions:** `ledger:read` (admin), `ledger:adjust` (super admin), `earnings:read-own` (seller).
- **Docs:** new `ledger-design.md`; updated API spec, database design, security, architecture, refund engine, payment lifecycle, idempotency, README, `frontend/types/api.ts`.

### Files

- Created:
  - `src/utils/ledger.ts`
  - `src/models/{append-only,ledger-account.model,ledger-journal.model,ledger-entry.model,seller-balance.model}.ts`
  - `src/services/ledger.service.ts`, `src/controllers/ledger.controller.ts`, `src/routes/ledger.routes.ts`, `src/jobs/ledger.job.ts`
  - `tests/unit/ledger.test.ts`, `tests/integration/ledger.test.ts`
  - `docs/ledger-design.md`
- Modified:
  - `src/app.ts`, `src/server.ts`, `src/config/constants.ts`
  - `src/models/{outbox-event,refund}.model.ts`
  - `src/services/{payment,refund}.service.ts`
  - `src/services/providers/{payment-provider,razorpay.provider,stripe.provider}.ts`
  - `src/utils/{pricing,refund-split}.ts`
  - tests: `helpers/{payment-provider,paid-order}.ts`, `unit/{pricing,payments,payment-orchestration,webhooks-refunds}.test.ts`, `integration/{checkout,refunds}.test.ts`
  - docs, README, `frontend/types/api.ts`

### Tests executed (2026-12-07)

| Check                                                   | Result                                                                                                                                                                            |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run format:check` / `typecheck` / `lint` / `build` | ✅ clean / 0 errors / 0 problems / ✅                                                                                                                                             |
| `TEST_REDIS_URL=redis://127.0.0.1:6380/1 npm test`      | ✅ 357 passed, 3 skipped (sandbox, no Razorpay test keys), 27 files (without `TEST_REDIS_URL`: 353 passed, the 4 BullMQ tests skipped)                                            |
| `ledger` + `refunds` + `webhooks` integration, 3 runs   | ✅ 33 / 33 each time                                                                                                                                                              |
| Frontend `tsc --noEmit`, `eslint` and prettier on types | ✅                                                                                                                                                                                |
| Built server against Compose MongoDB/Redis (port 4100)  | ✅ ready, 4 workers in-process (ledger publisher included), `/ledger` and `/earnings` answer `401` without auth, clean shutdown; smoke database and Redis db 1 removed afterwards |

New tests: 25 in total, 15 unit (`tests/unit/ledger.test.ts`) and 10 integration (`tests/integration/ledger.test.ts`). The 3 refund-split tests were rewritten for GST, and the adapter tests gained fee assertions.

- **Ledger imbalance rejected:** unbalanced, one-sided, zero/negative/fractional, too many lines, too large, seller-less seller lines, unknown accounts; an unbalanced manual adjustment returns 400 and posts nothing.
- **Duplicate posting:** re-delivering an event posts nothing; three concurrent publishers post each source once.
- **Immutability:** update, update many, delete many, find-and-delete, re-save and document delete all refused.
- **Reversal:** cancels exactly; once only; a reversal can't be reversed; two concurrent reversals → one 201, one 409.
- **Refunds:** an order refunded in two parts nets every account to zero; the split sums exactly in uneven parts, including the −1 paisa edge case.
- **Late money:** held as a refund liability and cleared by the recovery refund.
- **Unauthorized access:** sellers and customers can't read the ledger; admins can't adjust; a seller sees only their own earnings, even when asking for another seller's order.
- **Recovery:** a drifted seller balance is found by the integrity check and rebuilt; a broken event waits with its reason without blocking others.

### Known issues / next

- **Fees not reported at capture** (Stripe settling in another currency) aren't posted yet. Phase 9 settlement reconciliation will post them with the same key.
- **GST on gateway fees** is part of the fee expense (no input-tax-credit account yet).
- **`sellerNetPaise` changed meaning:** orders created before this phase keep the old value (total − commission). Only dev and test data is affected.
- **Refunds from before Phase 8** have no `taxReversalPaise`; the ledger treats it as 0 (the seller line takes it), which still balances.
- **Append-only is enforced in the app**, not by database permissions; the integrity check detects direct tampering. A restricted database role is a Phase 10 item.
- **Reports aggregate on each request.** Period closing balances can be added later without changing the entries.
- **Deferred:** notifications (outbox events without a ledger effect are marked `PUBLISHED` with no consumer).

**Next recommended milestone:** Phase 9, settlements and reconciliation (seller payouts from `SELLER_PAYABLE`, gateway settlement into `GATEWAY_CLEARING`, fee reconciliation, reconciliation runs).

## Phase 7: Webhooks and refunds ✅ (2026-12-07)

### Completed tasks

- **Webhook ingestion** (`POST /webhooks/razorpay`, `/webhooks/stripe`):
  - Raw-body routes, mounted before `express.json()` and the rate limit.
  - Signatures are checked inside each adapter (`parseWebhook`). Razorpay uses an HMAC of the body. Stripe uses `t.body` with a 5-minute replay window.
  - Events are saved to the `webhookEvents` inbox before the `200`. The unique `{ provider, eventId }` index removes duplicates. Only ids are stored, never the provider's payload.
- **Background processing** (`jobs/webhook.job.ts`):
  - BullMQ with 8 retries and exponential backoff.
  - **Dead-letter:** an event still failing after the last retry becomes `DEAD`.
  - A sweep re-queues events that were never queued.
  - Admin replay is audited.
  - Each event shows its processing status, attempts, last error and result.
- **Out-of-order safety:** events are triggers only. The worker re-reads the payment or refund from the provider and applies the existing idempotent, forward-only updates.
- **Refund engine** (`refund.service.ts`, [refund-engine.md](refund-engine.md)):
  - Full and partial refunds, several partial refunds per order, a reason and a note.
  - **Approval workflow:** the customer asks, then the store's seller or an admin approves or rejects. Admins can also refund directly. Customers can cancel while the request is undecided.
  - **Statuses:** `REQUESTED → APPROVED → PROCESSING → SUCCEEDED / FAILED`, with `REJECTED` and `CANCELLED` before approval.
  - **Over-refund protection:** the amount is reserved on the order with a conditional `$inc`, so the total can't be exceeded, even with concurrent requests.
  - The provider refund carries our refund id as its receipt.
  - **Retries:** "no answer" leaves the refund `PROCESSING`. It is found again by receipt, or re-sent after 2 minutes. A refused refund becomes `FAILED`, and an admin can retry it.
  - Refund webhooks finish pending refunds.
- **On success:**
  - **Order and payment:** both become `PARTIALLY_REFUNDED`, or `REFUNDED` once everything is back.
  - **Full refund:** downloads are revoked and physical stock is restocked. Bookings are left as they are, by your decision.
  - **Commission reversal and seller adjustment:** calculated with cumulative rounding, so the parts add up to the order's commission exactly. They are stored on the refund and sent in a `refund.succeeded` outbox event for the Phase 8 ledger.
- **Recovery refunds:** money captured for a checkout that had already closed, or on an abandoned order, is refunded automatically by the refund job, once per attempt.
- **Bug fixed (from Phase 5):** reconciling a partly refunded payment used to send it through `fulfil`, which found the checkout already `PAID` and flagged the payment as "captured for a closed checkout". That would have led to a second, wrong refund. `fulfil` now recognises a payment it already captured, whatever its status, and `settle` leaves `REFUNDED` tries to the refund engine.
- **Config:** `RAZORPAY_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_SECRET`, `REFUND_WINDOW_DAYS`.
- **Permissions:** `refunds:request` (customer, seller), `refunds:review` (seller, admin), `refunds:manage` and `webhooks:manage` (admin).
- **Docs:**
  - New: `webhook-flow.md`, `refund-engine.md`.
  - Added now because Phases 5 and 6 missed them: `payment-lifecycle.md`, `payment-orchestration.md`, `idempotency.md`.
  - Updated: API spec, database design, security, architecture, deployment, README, `.env.example`, `docker-compose.yml`, `frontend/types/api.ts`.

### Files

- Created:
  - `src/models/{refund,webhook-event}.model.ts`
  - `src/services/{refund,webhook}.service.ts`
  - `src/controllers/{refund,webhook}.controller.ts`
  - `src/routes/{refund,webhook}.routes.ts`
  - `src/jobs/{refund,webhook}.job.ts`
  - `src/utils/refund-split.ts`
  - `tests/helpers/paid-order.ts`
  - `tests/unit/webhooks-refunds.test.ts`
  - `tests/integration/{refunds,webhooks}.test.ts`
  - the five docs above
- Modified:
  - `src/app.ts`, `src/server.ts`
  - `src/config/{constants,env,logger}.ts`
  - `src/models/{order,payment,payment-attempt,download-grant}.model.ts`
  - `src/services/{payment,payment-provider,order}.service.ts`
  - `src/services/providers/{payment-provider,razorpay.provider,stripe.provider}.ts`
  - `src/utils/payment-state.ts`
  - `tests/helpers/payment-provider.ts` (refunds and signed webhooks in the fake)
  - `tests/unit/payments.test.ts`
  - docs, README, `.env.example`, `docker-compose.yml`, `frontend/types/api.ts`

### Tests executed (2026-12-07)

| Check                                                   | Result                                                                                                                                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run format:check` / `typecheck` / `lint` / `build` | ✅ clean / 0 errors / 0 problems / ✅                                                                                                                                                            |
| `TEST_REDIS_URL=redis://127.0.0.1:6380 npm test`        | ✅ 332 passed, 3 skipped (sandbox, no Razorpay test keys), 25 files                                                                                                                              |
| `refunds.test.ts` + `webhooks.test.ts` run 3 times      | ✅ 23 / 23 each time                                                                                                                                                                             |
| Frontend `tsc --noEmit` and `eslint types/api.ts`       | ✅                                                                                                                                                                                               |
| Built server against Compose MongoDB/Redis (port 4100)  | ✅ ready, 3 workers in-process, webhook endpoints answer `404` without provider keys and `400` for unknown providers, `/refunds` and `/webhook-events` answer `401` without auth, clean shutdown |

New tests: 34 in total, 11 unit and 23 integration.

- **Unit:**
  - Razorpay and Stripe webhook signatures: valid, wrong key, changed body, missing, too old, rotated secrets, malformed
  - event mapping
  - Stripe refund listing
  - the refund split adding up exactly, including large amounts
  - config and permissions
- **Integration, refunds:**
  - partial refund, then the remainder: order, payment, stock, split, and reconcile without a false flag
  - downloads revoked on a full refund
  - over-refunding
  - **5 concurrent partial refunds:** exactly 2 accepted
  - an idempotent replay
  - reject and cancel freeing the amount
  - ownership and permissions
  - the refund window
  - unpaid orders
  - **refund retry:** after a timeout the refund is re-sent once, at the right time
  - a lost reply found by receipt, with no second refund
  - provider refusal → `FAILED` → admin retry
  - a pending refund while the provider is down, then synced
  - an automatic recovery refund, created once
- **Integration, webhooks:**
  - bad signatures stored nowhere
  - `503` without a secret
  - a payment captured from a webhook when the browser never came back
  - **duplicate webhook events:** stored once and acted on once, even with two workers
  - **out-of-order webhook events:** an older `failed` after `captured`; refund events in reverse order
  - events that aren't ours ignored
  - Stripe signing and replay rejection
  - **failure recovery:** retry → sweep → `DEAD` → admin replay → processed
  - admin-only inbox

### Known issues / next

- **Capture called twice (harmless):** two workers settling the same authorisation at the same moment can both send the capture call. The provider captures once and refuses or replays the second, and fulfilment runs once. This is tested, and the behaviour dates from Phase 5.
- **Razorpay refunds and lost replies:** Razorpay refunds have no idempotency key, so a lost reply relies on finding the refund by receipt before any re-send. See security.md, "Known trade-offs (Phase 7)".
- **No ledger yet:** commission reversal and seller adjustment are calculated and sent in an outbox event, but nothing posts them to a ledger yet. The Phase 8 double-entry ledger will consume them. _(Done in Phase 8.)_
- **Deferred:** notifications. Outbox events for payments and refunds are waiting for a consumer.
- **No sandbox tests:** there are none yet for Stripe or for webhooks against the real providers.

**Next recommended milestone:** Phase 8, the financial engine (double-entry ledger, posting journals from `payment.captured` and `refund.succeeded`).

## Phase 6: Payment orchestration ✅ (2026-12-07)

### Completed tasks

- **Provider interface** extended: `capabilities` (currencies, methods, can cancel an order, needs a client secret), `fetchOrder`, `cancelOrder`, and an `idempotencyKey` on order and refund creation. Still the only interface in the codebase.
- **Stripe adapter** (`stripe.provider.ts`): REST over `fetch`, form-encoded, pinned `Stripe-Version`, `Idempotency-Key` on create, capture and refund. PaymentIntent = provider order (manual capture), Charge = provider try. No browser signature: the outcome is always read from Stripe. Field names and the API version were taken from the official `stripe` npm package (the docs site was not reachable from the build machine).
- **Gateway routing** (`utils/payment-routing.ts`, pure): by currency, country, method, admin enablement, priority, configured keys, capabilities and health, with a stable reason for every provider skipped. Admin settings in `paymentProviderConfigs`, behind `/payment-providers` (list, update, routing preview, reset health; audited).
- **Provider health**: a circuit breaker shared through MongoDB. Only "no answer" errors count; `PROVIDER_FAILURE_THRESHOLD` in a row takes a provider out of routing for `PROVIDER_COOLDOWN_SECONDS`; any success restores it.
- **Idempotency**: `Idempotency-Key` required on `POST /payments` and `POST /payments/mine/:id/switch-provider`, optional on `POST /checkout`. Atomic reservation (unique index), request hash, `422 IDEMPOTENCY_CONFLICT`, `409` while the first request runs, replay of the stored answer (`Idempotent-Replayed: true`), TTL cleanup, takeover after 60 s. Nothing is kept in memory.
- **Retries and failure recovery**: a payment with no order is re-routed on the next start, so it avoids a provider that is down. A payment with an order moves only through `switch-provider`, which needs a clear answer from the old provider (an uncertain one gives `409`), settles every try, refuses while one is in flight, cancels the old order where possible (Stripe), then swaps in one transaction (`payment.provider_switched` outbox event). Money arriving on an abandoned order is never captured, and money the provider captured anyway is flagged for refund. A new worker job reconciles payments stuck in `AUTHORIZED` every 2 minutes; expiry cancels the provider order where it can.
- **Config**: `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` (both or none, same mode), `PROVIDER_FAILURE_THRESHOLD`, `PROVIDER_COOLDOWN_SECONDS`, `IDEMPOTENCY_TTL_HOURS`. Permission `payment-providers:manage` (admins).
- **Docs**: API spec (idempotency, payments, gateway routing, `/payment-providers`, headers, permissions), database design (2 new collections, `providerOrders`), security (Phase 6 controls and trade-offs), architecture, deployment, README, `.env.example`, `docker-compose.yml`. Frontend `types/api.ts` updated.

### Files

- Created: `src/services/providers/stripe.provider.ts`, `src/services/{payment-provider,idempotency}.service.ts`, `src/models/{payment-provider-config,idempotency-record}.model.ts`, `src/middlewares/idempotency.middleware.ts`, `src/controllers/payment-provider.controller.ts`, `src/routes/payment-provider.routes.ts`, `src/utils/payment-routing.ts`, `tests/unit/payment-orchestration.test.ts`, `tests/integration/payment-orchestration.test.ts`.
- Modified: `src/app.ts`, `src/server.ts`, `src/config/{constants,env,logger}.ts`, `src/models/payment.model.ts`, `src/services/payment.service.ts`, `src/services/providers/{payment-provider,razorpay.provider}.ts`, `src/controllers/payment.controller.ts`, `src/routes/{payment,checkout}.routes.ts`, `src/jobs/checkout-expiry.job.ts`, `tests/helpers/payment-provider.ts` (fake Razorpay or Stripe), `tests/unit/payments.test.ts`, `tests/integration/{payments,checkout-expiry-job}.test.ts`, `tests/sandbox/razorpay.sandbox.test.ts`, docs, `.env.example`, `docker-compose.yml`, README, `frontend/types/api.ts`.

### Tests executed (2026-12-07)

| Check                                                   | Result                                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run format:check` / `typecheck` / `lint` / `build` | ✅ clean / 0 errors / 0 problems / ✅                                                           |
| `TEST_REDIS_URL=redis://127.0.0.1:6380 npm test`        | ✅ 298 passed, 3 skipped (sandbox, no Razorpay test keys), 22 files                             |
| Both payment integration files run 3 times              | ✅ 39 / 39 each time                                                                            |
| Frontend `tsc --noEmit` and `eslint types/api.ts`       | ✅                                                                                              |
| Built server against Compose MongoDB/Redis (port 4100)  | ✅ ready, workers in-process, `/payment-providers` mounted (`401` without auth), clean shutdown |

New tests (36): 13 unit and 23 integration, using a fake Razorpay and a fake Stripe.

- **Unit**:
  - routing rules, including priority, ties, every skip reason and countries
  - Stripe adapter: form body, headers, intent and charge mapping, the capture flow, cancelling an already-cancelled intent, no signature, and REJECTED vs UNCERTAIN for 402, 404, 409, 429, 5xx, a timeout and an unknown status
  - hashing that does not depend on key order
  - health tracking
  - Stripe config rules and permissions
- **Integration**:
  - routing: INR → Razorpay, USD → Stripe with a client secret, admin disable, method and country, and a `503` with the reasons
  - Stripe end to end
  - idempotency: missing key, duplicate request replay, same key with a different payload → `422`, 4 concurrent requests with the same key → one execution, key freed after a `503`, and a `POST /checkout` replay
  - circuit breaker: down after 2 timeouts → routed to Stripe → admin reset; clear refusals do not count
  - **gateway fallback after an uncertain outcome**: switch refused while the old provider is down or a try is in flight; a payment that went through is captured instead; switch after a failed try; late money on an abandoned order is not captured or is flagged for refund; the Stripe order is cancelled when switching away from it; `503` when no other provider fits
  - a lost capture reply finished by `reconcileStuckPayments`
  - the admin API: `403` for non-admins, capability limits, validation and routing preview

### Known issues / next

- No Stripe sandbox test yet (it would need `STRIPE_TEST_SECRET_KEY`); the adapter was tested against a fake `fetch` built from the official package's types.
- Refunds and webhooks (Razorpay and Stripe) are Phase 7. Until then, payments flagged `refundRequired` must be refunded from the provider dashboard.
- The frontend does not load Stripe.js yet; the API returns everything it needs (`key`, `clientSecret`).

## Phase 5: Razorpay ✅ (2026-12-07)

### Completed tasks

- **Provider interface** (`services/providers/payment-provider.ts`): `createOrder`, `fetchPayment`, `fetchOrderPayments`, `capturePayment`, `verifyPayment`, `createRefund`, `fetchRefund`, with common types and two error kinds (`REJECTED`, `UNCERTAIN`).
- **Razorpay adapter** (`razorpay.provider.ts`): REST over `fetch` (no SDK), Basic auth, timeout (`PAYMENT_PROVIDER_TIMEOUT_MS`), orders with **manual capture**, constant-time signature check. Field names checked against the official `razorpay` npm package's type definitions (the docs site was not reachable from the build machine).
- **Payment records**: one `Payment` per checkout, with the amount copied from the checkout; one `PaymentAttempt` per Razorpay payment (failed card, then a successful UPI...).
- **State machine** (`utils/payment-state.ts`): `CREATED → PENDING → AUTHORIZED → CAPTURED`, plus `FAILED` (retry allowed on the same order), `CANCELLED`, and refund states for Phase 7. Every change is a conditional update.
- **Checkout integration**: `POST /payments` returns what Razorpay Checkout needs (key id, order id, amount, timeout = time left on the hold). `POST /payments/mine/:id/verify` checks the signature, fetches the payment from Razorpay, locks the checkout, captures, then fulfils in one transaction.
- **Fulfilment on capture**: checkout and orders `PAID`, stock leaves `onHand`, bookings `CONFIRMED`, download grants for digital items (`GET /orders/mine/:id/items/:itemId/download`, seller's download limit enforced atomically), bought lines removed from the cart, `payment.captured` outbox event.
- **Recovery**: `POST /payments/mine/:id/reconcile` (customer) and `POST /payments/:id/reconcile` (admin) ask Razorpay for every try; the expiry worker reconciles before releasing a checkout with a started payment.
- **Safety rules**: a checkout being captured cannot expire, be cancelled or be replaced. Nothing is captured for a closed checkout (the bank releases the authorisation). Money captured anyway for a closed checkout is flagged `refundRequired` with an outbox event. Timeouts are never treated as failures.
- **Admin**: `GET /payments`, `GET /payments/:id` (with attempts), permissions `payments:read-all` and `payments:reconcile`.
- **Config**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (both or neither, required in production), `PAYMENT_PROVIDER_TIMEOUT_MS`.
- **Docs**: API spec (payments section and state table, download endpoint), database design (3 new collections and new fields), security (Phase 5 controls and trade-offs), architecture (payment flow), README, deployment, `.env.example`, `docker-compose.yml`. Frontend `types/api.ts` has the payment types.

### Files

- Created: `src/services/providers/{payment-provider,razorpay.provider}.ts`, `src/services/payment.service.ts`, `src/controllers/payment.controller.ts`, `src/routes/payment.routes.ts`, `src/models/{payment,payment-attempt,download-grant}.model.ts`, `src/utils/payment-state.ts`, `tests/helpers/payment-provider.ts` (fake Razorpay), `tests/unit/payments.test.ts`, `tests/integration/payments.test.ts`, `tests/sandbox/razorpay.sandbox.test.ts`.
- Modified: `src/app.ts`, `src/server.ts`, `src/config/{constants,env,logger}.ts`, `src/models/{checkout,order,inventory-reservation,booking}.model.ts`, `src/services/{checkout,order}.service.ts`, `src/controllers/order.controller.ts`, `src/routes/order.routes.ts`, `src/jobs/checkout-expiry.job.ts`, `tests/unit/config.test.ts`, `tests/integration/checkout-expiry-job.test.ts`, `vitest.config.ts` (sandbox project), `package.json` (`test:sandbox`), docs, `.env.example`, `docker-compose.yml`, `frontend/types/api.ts`.

### Tests executed (2026-12-07)

| Check                                                   | Result                                                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run format:check` / `typecheck` / `lint` / `build` | ✅ clean / 0 errors / 0 problems / ✅                                                             |
| `TEST_REDIS_URL=redis://127.0.0.1:6380 npm test`        | ✅ 262 passed, 3 skipped (sandbox, no Razorpay test keys), 21 files                               |
| `payments.test.ts` + `checkout.test.ts` run 3 times     | ✅ 33 / 33 each time                                                                              |
| Built server against Compose MongoDB/Redis              | ✅ starts with "payments turned off" warning without keys, worker in-process, `/payments` mounted |
| `npm run test:sandbox` (real Razorpay test mode)        | ⏭️ not run: needs `RAZORPAY_TEST_KEY_ID` / `RAZORPAY_TEST_KEY_SECRET`                             |

New tests (26 run + 3 sandbox): 10 unit (state machine, config and permissions, adapter: order body with manual capture and auth header, payment mapping, capture call, REJECTED vs UNCERTAIN for 4xx/5xx/429/timeout/non-JSON/unknown status, signature check, refunds) and 16 integration with a fake Razorpay. They cover:

- **Successful payment**, end to end: stock, booking, cart, outbox and downloads, including the download limit under 4 concurrent clicks.
- **Failed payment, then a retry** on the same order.
- **Duplicate requests**: three concurrent starts create one provider order, and a repeated verify fulfils once.
- **Concurrent verifies** of the same payment fulfil once.
- **Forged signature** or a reply for another order is refused.
- **Amount mismatch**: the payment is not captured.
- **Capture timeout (uncertain outcome)**: the checkout stays locked, even past expiry with the provider down, and is finished later by reconcile.
- **Crash after provider success** (verify never called): the expiry sweep captures instead of expiring.
- **Checkout timeout**: expired, the payment is cancelled, and a late payment is not captured.
- **Provider down at expiry**: the checkout still expires safely.
- **Late auto-captured money** is flagged for refund.
- **Refused capture** releases the lock.
- **Ownership**: other customers get 404 and non-admins get 403.
- **No provider configured**: 503.
- **Provider order creation** timing out or being rejected, then retried.

### Known issues

- **Not tried against real Razorpay yet.** Run `npm run test:sandbox` with test keys, then make one test payment through Razorpay Checkout (needs the frontend or a small HTML page). In particular, confirm Razorpay accepts `payment.capture = "manual"` with `manual_expiry_period` on order creation.
- **Refunds are not executed** (Phase 7). Payments flagged `refundRequired` must be refunded from the Razorpay dashboard for now.
- **No webhooks** (Phase 7). Recovery relies on verify, reconcile and the expiry worker.
- **No `Idempotency-Key` header** (Phase 6). The endpoints are idempotent by design, so retries are already safe.
- **INR only**: Razorpay is configured for rupees. Other currencies come with Stripe and gateway selection (Phase 6).
- **Minimum payable amount is ₹1.00.** A checkout that totals less (e.g. a 100% coupon) cannot be paid online yet.
- **Payment and attempt statuses can drift.** The payment stays `CANCELLED` even when a late capture is flagged `refundRequired`: the attempt records the money, and refunds will reconcile it.
- **Outbox events are still not published.**

### Next recommended milestone

**Phase 6: Payment orchestration** (Stripe adapter, gateway selection, `Idempotency-Key` with stored responses, provider health, safe retries).

## Phase 4: Checkout and orders ✅ (2026-12-07)

### Completed tasks

- **Checkout preview**: prices the cart from the database (same code as the cart page), split into one order per store, with GST, coupon discount and shipping; holds nothing.
- **Price calculation** (`utils/pricing.ts`, pure): GST-inclusive prices split into taxable value + tax per line; coupon discounts shared across lines by value to the exact paisa; flat per-line shipping; per-order and checkout totals.
- **Commission**: admin rules per seller, category or globally (`/commissions`), most specific wins, default `DEFAULT_COMMISSION_BPS` (10%). Charged on the taxable value after discount. Each order line keeps the rate it used.
- **Seller coupons** (`/coupons`): percent (optional cap) or flat, minimum order, start/expiry, usage limit, on/off. One coupon per store per checkout; usage counted atomically and given back when a checkout is cancelled or expires.
- **Inventory reservations**: stock moves `available → reserved` with one conditional update per line; reservations recorded in `inventoryReservations`.
- **Booking reservations**: one place per service slot taken with an atomic counter (`bookingSlots`), recorded in `bookings`; the public slots endpoint and the cart now show real remaining places.
- **Consolidated checkout** with **seller-specific orders**: one transaction creates everything or nothing; one open checkout per user (a new one replaces the old one); orders are immutable price snapshots with human-readable order numbers.
- **Expiry**: BullMQ (`jobs/checkout-expiry.job.ts`) with a delayed job per checkout plus a sweep every minute, retries with backoff, failed jobs kept; runs inside the API process (`RUN_WORKERS=true`). Reads also expire overdue checkouts on the spot.
- **Orders API**: buyer (`/orders/mine`), seller (`/orders/selling`, with commission and net), admin (`/orders`).
- **Products**: `taxRateBps` (GST rate, 0–40%).
- **Outbox**: `checkout.created/cancelled/expired` events written in the same transaction (the publisher comes with the first consumer).
- **Docs**: API spec, database design (8 collections), security, architecture (checkout flow, jobs), README, `.env.example`, deployment. Frontend `types/api.ts` has the checkout, order, coupon and commission types.

### Files

- Created: `src/models/{checkout,order,inventory-reservation,booking,booking-slot,coupon,commission-rule,outbox-event}.model.ts`, `src/models/address.schema.ts`, `src/services/{checkout,order,coupon,commission}.service.ts`, `src/controllers/{checkout,order,coupon,commission}.controller.ts`, `src/routes/{checkout,order,coupon,commission}.routes.ts`, `src/jobs/checkout-expiry.job.ts`, `src/utils/pricing.ts`, `tests/unit/pricing.test.ts`, `tests/integration/{checkout,checkout-expiry-job}.test.ts`.
- Modified: `src/app.ts`, `src/server.ts` (queue, worker, shutdown), `src/config/{constants,env,redis}.ts`, `src/models/product.model.ts`, `src/services/{product,cart}.service.ts`, `package.json` (+ `bullmq`), `.env.example`, `docker-compose.yml`, docs, `frontend/types/api.ts`.

### Tests executed (2026-12-07)

| Check                                                   | Result                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------- |
| `npm run format:check` / `typecheck` / `lint` / `build` | ✅ clean / 0 errors / 0 problems / ✅                                  |
| `TEST_REDIS_URL=redis://127.0.0.1:6380 npm test`        | ✅ 236 / 236 (18 files)                                                |
| `tests/integration/checkout.test.ts` run 3 times        | ✅ 17 / 17 each time (race tests stable)                               |
| `frontend/types/api.ts`                                 | ✅ strict `tsc` and Prettier on the file (frontend deps not installed) |

New tests (32): 13 unit (GST split, coupon rounding/caps/minimum, order pricing, discount allocation, a 300-order randomised consistency check, totals, commission rule priority, permissions, checkout config) and 19 integration: preview (prices from the database, client prices ignored, no commission shown, nothing held), empty cart and cart issues, checkout across two sellers (orders per store, address only where needed, stock and slot held, expiry scheduled, outbox event), commission snapshot and order privacy (buyer / other buyer / other seller / admin), immutable order snapshot, cancel (everything back exactly once), new checkout replaces the open one, expiry sweep (once, even when run twice), lazy expiry on read, **last unit: two concurrent checkouts → one wins**, **last slot place: three concurrent checkouts → one wins**, coupons (capped percent on its own store only, unknown/other store/minimum, **usage limit 1 with three concurrent checkouts → one use**, ownership, unique codes), commission rules (priority, never changes existing orders, admin only), GST rate validation, admins kept out of checkout, and the real BullMQ worker on Redis (a delayed job expires a checkout once even if scheduled twice; the sweep job).

### Known issues

- ~~**No payment yet**~~: fixed in Phase 5 (payment, confirmed holds, cart clean-up, digital downloads).
- ~~Starting a new checkout cancels the open one even during a payment~~: fixed in Phase 5 (refused while a capture is in progress).
- No `Idempotency-Key` on `POST /checkout` yet (a double submit is harmless: the second replaces the first). The master prompt puts idempotency keys in Phase 6.
- Shipping is a flat charge per physical line and carries no GST. TCS/TDS and GST on the commission are not computed (ledger, Phase 8).
- One coupon per store; no per-customer coupon limit.
- Outbox events are written but nothing publishes them yet.
- Booking cancellation, rescheduling, completion and order fulfilment (shipping, delivery) need paid orders and come later.
- GST slabs are not hard-coded (any whole rate 0–40% is accepted); the seller is responsible for picking the right rate.

### Next recommended milestone

**Phase 5: Razorpay** (payment records and attempts, provider order creation, signature verification, payment state machine, idempotency keys, then confirming holds, emptying the cart and creating entitlements on verified payment).

## Phase 3: Marketplace ✅ (2026-12-07)

### Completed tasks

- **Stores**: approved sellers create up to 5 stores (unique slug, address, support email), edit, open/close, upload a logo. Public store page by slug. Admins list, suspend (with reason) and reinstate.
- **Products**: one model for `PHYSICAL` (variants with SKU, options, price, stock, shipping), `DIGITAL` (private file, download limit, access days) and `SERVICE` (time zone, weekly hours, duration, buffer, capacity, booking window, notice, blocked dates). Lifecycle DRAFT → PUBLISHED → ARCHIVED with checks before publishing (e.g. a digital product needs its file). Admin block/unblock, audited.
- **Inventory**: `available = onHand - reserved`; set/adjust stock with one atomic conditional update (never negative, never below reserved; tested with concurrent requests), audited. Unique SKUs per seller, enforced by a unique index.
- **Availability**: pure slot generator in the seller's time zone, correct across daylight-saving changes; public `GET /products/:idOrSlug/slots`.
- **Search**: public catalogue with weighted full-text search, filters (type, category, store, currency, price range, in stock) and sorting. Only published products of active stores and approved sellers (`storeVisible`, kept in sync in the same transaction as status changes).
- **Uploads (Cloudinary)**: multipart routes mounted before the JSON-only middleware, auth and ownership checked first, real type detected from the bytes, size limits, private raw storage for digital files with SHA-256, signed links that expire after 5 minutes. Without Cloudinary settings (dev/test) uploads answer 503 and everything else works.
- **Cart** (customers and sellers; sellers cannot buy their own products): priced on the server on every read, flags unavailable/out-of-stock/stale-slot lines and leaves them out of the subtotal, one currency, line and quantity limits, optimistic concurrency (no lost updates from two tabs).
- **Seller management**: admin suspend/reactivate a seller, which hides or restores all of their products.
- **MongoDB 8.2** in Compose (fixes the Phase 2 known issue on kernel ≥ 6.19).
- **Docs**: API spec (stores, products, uploads, cart, permissions), database design (3 collections, stock invariant, indexes), security, architecture, deployment, README, `.env.example`. Frontend `types/api.ts` has the Store, Product, Cart and Slot types.

### Files

- Created: `src/models/{store,product,cart}.model.ts`, `src/services/{store,product,cart,storage}.service.ts`, `src/controllers/{store,product,cart}.controller.ts`, `src/routes/{store,product,cart,upload}.routes.ts`, `src/middlewares/upload.middleware.ts`, `src/utils/availability.ts`, `tests/helpers/{marketplace,storage}.ts`, `tests/unit/{availability,marketplace}.test.ts`, `tests/integration/{catalog,cart}.test.ts`.
- Modified: `src/app.ts`, `src/config/{constants,env,logger}.ts`, `src/services/seller.service.ts`, `src/controllers/seller.controller.ts`, `src/routes/{seller,admin}.routes.ts`, `src/utils/{money,validation}.ts`, `tests/helpers/auth.ts`, `tests/unit/config.test.ts`, `package.json` (+ `cloudinary`, `multer`, `file-type`, `@types/multer`), `docker-compose.yml` (`mongo:8.2`, Cloudinary env), `.env.example`, docs, `frontend/types/api.ts`.

### Tests executed (2026-12-07)

| Check                                                         | Result                                                                                                                                                         |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run format:check` / `typecheck` / `lint` / `build`       | ✅ clean / 0 errors / 0 problems / ✅                                                                                                                          |
| `TEST_REDIS_URL=redis://127.0.0.1:6380 npm test`              | ✅ 204 / 204 (15 files): 114 unit, 90 integration                                                                                                              |
| Integration suite against the Compose MongoDB 8.2 replica set | ✅ 90 / 90                                                                                                                                                     |
| Smoke test: real `server.ts` + Compose MongoDB + Redis        | ✅ super admin → register → apply → approve → store → product → publish → search finds it → image upload answers 503 without Cloudinary → cart subtotal 150000 |
| `frontend/types/api.ts`                                       | ✅ strict `tsc` and Prettier on the file (frontend `node_modules` not installed, full frontend checks not run)                                                 |

New tests (73): 36 unit (slot generation across daylight saving, time zones, notice, booking window, blocked dates; permissions; lowest price; publish checks; status moves; product schema; cart pricing and issues; whole-quantity money multiply; slugs; real-type detection; file-name cleaning; Cloudinary 503 stub and signed download URL; config test extended for the Cloudinary rules) and 37 integration: stores (limits, slugs, ownership 404s, open/close, admin suspend hides products), products of all three types, publish rules, variants and **concurrent stock changes**, SKU uniqueness, search/filters/sort, operator injection ignored, slots, admin block, seller suspend/reactivate, uploads (logo replace, product image add/delete, fake `.png` executable, size, content type, digital file + private download link), cart (server pricing, client price ignored, merge, stock and line limits, duplicates, own-store purchase, admin denied, currency, price change and unpublished flags, **five concurrent adds never lose an update**).

### Known issues

- ~~No bookings or reservations yet~~: added in Phase 4 (the cart's stock check is still only a friendly check; checkout holds the stock).
- **Shipping is a flat charge per product**; no zones or weight-based rates.
- Cloudinary's free plan limits raw files to 10 MB (the default `UPLOAD_FILE_MAX_BYTES`).
- A suspended seller keeps the `SELLER` role; they are blocked by the `APPROVED` check instead.
- Uploads were tested with an in-memory fake storage; a real Cloudinary upload needs the `CLOUDINARY_*` variables set in `backend/.env`.
- OpenAPI still deferred; no frontend pages yet (decision: backend only).

### Next recommended milestone

**Phase 4: Checkout and orders** (checkouts, orders split per seller, stock reservations with expiry, service bookings, digital entitlements, commission rules, outbox events).

## Phase 2: Authentication ✅ (2026-12-07)

### Completed tasks

- **Users**: registration (always `CUSTOMER`), login, `/auth/me`. Argon2id hashing with re-hash on login, constant-time-ish login for unknown emails.
- **Tokens**: 15-min HS256 access JWT (`jose`) in the body; 30-day refresh token in an httpOnly cookie scoped to `/api/v1/auth`, stored hashed in `sessions`. Rotation on every refresh (atomic), family revocation on reuse after a 10 s grace window. CSRF header required on cookie endpoints.
- **Logout**: this device (`/auth/logout`), every device incl. live access tokens (`/auth/logout-all` via `tokensValidAfter`).
- **Email verification and password reset**: one-time hashed tokens with TTL (24 h / 30 min), atomic consumption, superseded by newer links. Reset revokes all sessions. Change password keeps the current device logged in and logs out the others.
- **Email delivery**: nodemailer SMTP (`SMTP_*`); without `SMTP_HOST` emails are logged (dev/test only, production refuses to start).
- **Roles and permissions**: `PERMISSIONS` + `ROLE_PERMISSIONS` in `constants.ts`; `requireAuth`, `requirePermission`, `requireRole` middlewares. User loaded per request so suspension and role changes apply immediately.
- **Admin controls**: list/search/filter users, view user, change role (admin roles only by super admin, no self-change, SELLER only through approval), suspend (kills sessions and tokens) / reactivate.
- **Seller onboarding**: apply (verified email required), view own application, admin list/review, approve (transaction: seller APPROVED + user SELLER + audit), reject with reason, re-apply after rejection.
- **Audit logs**: append-only `auditLogs`, written in the same transaction as the change; `GET /admin/audit-logs` for super admins.
- **Super admin bootstrap**: `npm run create-super-admin`.
- **Auth rate limit**: separate Redis store (`payflow:rl:auth:`), 20 requests / 15 min / IP on credential and email endpoints.
- **Docs**: API spec (all new endpoints, roles table), database design (5 collections), security (controls + trade-offs), architecture, README, `.env.example`. Frontend `types/api.ts` updated with auth/user/seller shapes.

### Files

- Created: `src/models/{user,session,auth-token,seller,audit-log}.model.ts`, `src/services/{auth,user,seller,audit,email}.service.ts`, `src/controllers/{auth,user,seller,admin}.controller.ts`, `src/routes/{auth,user,seller,admin}.routes.ts`, `src/middlewares/auth.middleware.ts`, `src/scripts/create-super-admin.ts`, `tests/helpers/auth.ts`, `tests/unit/auth.test.ts`, `tests/integration/{auth,admin}.test.ts`.
- Modified: `src/app.ts`, `src/server.ts`, `src/config/{constants,env,logger}.ts`, `src/middlewares/security.middleware.ts` (CSRF header in CORS), `src/utils/{errors,response}.ts`, `src/types/express.d.ts`, `tests/helpers/test-app.ts`, `tests/unit/config.test.ts`, `package.json` (+ `argon2`, `jose`, `cookie-parser`, `nodemailer`, `@types/cookie-parser`; `create-super-admin` script), `.env.example`, `docker-compose.yml` (auth/SMTP env passed to the API container), docs, `frontend/types/api.ts`.
- Removed: `src/models/.gitkeep`.

### Tests executed (2026-12-07)

| Check                                                        | Result                                                                                                                                                                    |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run format:check`                                       | ✅ clean                                                                                                                                                                  |
| `npm run typecheck`                                          | ✅ 0 errors                                                                                                                                                               |
| `npm run lint`                                               | ✅ 0 problems                                                                                                                                                             |
| `TEST_REDIS_URL=redis://127.0.0.1:6380 npm test`             | ✅ 131 / 131 (11 files), 0 skipped                                                                                                                                        |
| `npm run build`                                              | ✅                                                                                                                                                                        |
| Smoke test: real `server.ts` + Redis + in-memory replica set | ✅ super admin script, register → httpOnly cookie → refresh → dev-logged verification link → verify → audit log listing; no passwords in logs; auth limiter keys in Redis |

New tests (63): 20 unit (permissions map, `canManageRole`, Argon2id, token generation/hashing, JWT valid/expired/tampered/wrong secret/`none`/wrong issuer, register schema normalisation + mass assignment, auth config validation) and 43 integration: register (cookie flags, hash at rest, mass assignment, duplicate incl. casing, **3 concurrent same-email registrations → one account**), login (same error for unknown email/wrong password, failed-login audit, forged tokens, suspended user with pre-issued token), refresh (CSRF required, rotation, **3 concurrent refreshes → exactly one wins**, **reuse after grace → family revoked + audited**), logout / logout-all (kills live access tokens), email verification (once, superseded links, resend after verify), password reset (same response for unknown email, revokes everything, single use), change password, auth rate limit (429), RBAC (customer/seller 403 on admin routes, audit logs super-admin only, **role change effective immediately on an existing token**), admin rules (admin cannot promote/suspend admins, self role change, SELLER role via approval only), search treats regex characters literally, suspend/reactivate, seller apply → approve (role switches on the same token), **3 concurrent approvals → one**, **approval rolled back when the applicant is suspended**, reject → re-apply, sellers/admins cannot apply.

### Known issues

- ~~Compose MongoDB does not start on kernel ≥ 6.19 (`mongo:8.0`, SERVER-121912)~~: fixed in Phase 3 by moving to `mongo:8.2`.
- OpenAPI generation still deferred (decision: hand-written spec for now).
- Auth rate limiter fails open when Redis is down (same as the global limiter).
- No frontend auth pages yet (decision: backend only this phase). The frontend must use `credentials: "include"`, keep the access token in memory, send `X-PayFlow-CSRF: 1` on refresh/logout, and make refresh single-flight across tabs.
- ~~Seller `SUSPENDED` had no endpoint~~: added in Phase 3.

### Next recommended milestone

**Phase 3: Marketplace** (stores, physical/digital products, services, inventory, availability, search, cart), building on `requirePermission` and seller ownership checks.

## Phase 1: Foundation ✅ (2026-12-05)

### Completed tasks

- npm-workspaces monorepo: `apps/backend`, `apps/frontend`, `packages/{constants,shared-types,validators}`.
- Strict shared TypeScript config (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`, NodeNext ESM); project references for packages.
- Type-aware ESLint (`strictTypeChecked`, class declarations banned in backend), Next.js ESLint config for the web app, Prettier, EditorConfig.
- **Backend foundation** (Express 5, functional DI):
  - Zod-validated, frozen configuration (`loadConfig` is pure).
  - Pino logger with secret redaction; pino-http with minimal serializers, request-id correlation and quiet health probes.
  - Centralized errors: tagged `AppError` factories, uniform error envelope, safe 5xx, body-parser error mapping (400/413/415).
  - `validated()` request validation (typed parsed input, mass-assignment protection).
  - Helmet (strict CSP), CORS allowlist, Redis-backed global rate limiter, JSON-only body policy with size limit.
  - MongoDB via `createConnection` with replica-set guard, `sanitizeFilter`, majority write concern; `TransactionRunner`.
  - Redis client tuned for fail-fast request-path use.
  - Health module (domain/application/presentation): `/api/v1/health/live`, `/api/v1/health/ready` with per-check timeouts and a draining check.
  - Sentry v11 preload (`instrument.ts`) with data collection locked down; `ErrorReporter` port.
  - Graceful shutdown (drain → HTTP → Redis → Mongo, forced exit deadline) and LB-friendly server timeouts.
  - Integer money primitives (`applyBasisPoints` with explicit rounding, `allocateProportionally` conserving totals).
- **Infrastructure**: Docker Compose with MongoDB 8 (8.2 since Phase 3) single-node replica set (auto-initiated by its healthcheck), Redis 7.4 (`noeviction`, AOF), and the API container; multi-stage non-root backend image.
- **Frontend**: Next.js 16 + Tailwind 4 design tokens, TanStack Query provider, typed API client for the envelope, landing page, live `/status` page (server-rendered, then polled client-side).
- **CI**: GitHub Actions running format check, typecheck, lint, unit, integration (with Redis service), build and Docker build.
- **Docs**: README, architecture, database design, API specification, security, deployment, this file.

### Repository restructure (2026-12-05, after review)

At the user's request, the npm-workspaces monorepo was replaced by **two fully independent apps**. The root holds only `backend/`, `frontend/` and `README.md`.

- `apps/backend` → `backend/`, `apps/frontend` → `frontend/`. Each has its own `package.json`, lockfile, tsconfig, ESLint, Prettier, `.gitignore`, `.nvmrc`.
- Shared packages removed. Backend copies: `src/config/constants.ts`, `src/types/api.ts`, `src/utils/schemas.ts`. Frontend: `lib/constants.ts`, `types/api.ts` (API response shapes only).
- Docker Compose, `Dockerfile` (now a simple single-package build), the MongoDB bootstrap script (`docker/mongo/`) and all docs moved into `backend/`.
- GitHub Actions workflow removed: `.github/` must live at the repository root. To be re-added in Phase 10 (or earlier on request).
- Unused frontend dependencies (`react-hook-form`, `@hookform/resolvers`) dropped until forms are built.

### Verification executed (2026-12-05, re-run after the restructure, from each folder)

| Check                                                     | Command                                                        | Result                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Formatting                                                | `npm run format:check`                                         | ✅ clean                                                                                   |
| Typecheck (backend incl. tests; frontend)                 | `npm run typecheck`                                            | ✅ 0 errors                                                                                |
| Lint                                                      | `npm run lint`                                                 | ✅ 0 problems                                                                              |
| Unit tests                                                | `npm run test:unit`                                            | ✅ 61 / 61 (7 files)                                                                       |
| Integration tests: in-process replica set + Compose Redis | `TEST_REDIS_URL=… npm test`                                    | ✅ 71 / 71 total (9 files)                                                                 |
| Integration tests: Compose MongoDB `rs0` + Redis          | `TEST_MONGODB_URI=… TEST_REDIS_URL=… npm run test:integration` | ✅ 10 / 10                                                                                 |
| Production build                                          | `npm run build`                                                | ✅ API (`backend/`), Next.js (`frontend/`)                                                 |
| Docker image                                              | `docker compose up -d --build backend`                         | ✅ container healthy, `/health/ready` → 200                                                |
| Graceful shutdown                                         | `docker compose stop backend`                                  | ✅ drain → http → redis → mongodb, exit 0                                                  |
| Dev workflow                                              | `npm run dev` (backend) + `npm run start` (frontend)           | ✅ API ready; `/status` renders "Operational"; CORS preflight allowed for `localhost:3000` |

Notable behaviours proven by tests: transaction commit/rollback (including a unique-index violation mid-transaction), 10 concurrent conflicting transactions all applied exactly once, `sanitizeFilter` neutralising `{ $ne: null }`, Redis rate-limit counters shared by two app instances, readiness flipping to 503 when MongoDB disconnects, hung health checks bounded by timeout, unexpected errors hidden from clients and reported once, money allocation conserving totals over 500 randomised cases.

Not verified: a browser-rendered visual review of the frontend (the browser automation extension was not connected). Server-rendered HTML was checked with `curl`.

### Known issues / decisions to revisit

- **ESLint 9.39** is end-of-life upstream, but `eslint-config-next` depends on plugins without ESLint 10 support. Upgrade once they catch up.
- **TypeScript pinned to 6.0.x** until `typescript-eslint` / `eslint-config-next` support ≥ 6.1 / 7.x.
- `sanitizeFilter` requires `mongoose.trusted()` around intentional query operators in repositories (documented in database-design.md).
- Readiness returns the success envelope with HTTP 503 when degraded (documented exception).
- `mongodb-memory-server` downloads a `mongod` binary on first use. Offline machines should use `TEST_MONGODB_URI` with the Compose service.
- Local Compose MongoDB runs without authentication (bound to `127.0.0.1` only). Production uses Atlas with auth/TLS.
- No OpenAPI document yet; generation from Zod schemas is planned with the first feature endpoints (Phase 2).
- The repository is not yet a git repository (`git init` was not run).
- No CI until a root `.github/` folder is allowed (see restructure note).
- Frontend API types (`frontend/types/api.ts`) are a hand-maintained mirror of the API spec.

### Remaining tasks (later phases)

Phases 2–10 as defined in the project brief: authentication & RBAC, marketplace, checkout & orders, Razorpay, payment orchestration & idempotency, webhooks & refunds, ledger, settlements & reconciliation, production hardening.

### Next recommended milestone

**Phase 2: Authentication.** Users/sellers schemas, Argon2id hashing, JWT access + rotating refresh tokens with reuse detection, email verification & password reset (token-hash storage, delivery port with a dev mailer), role and permission middleware, seller onboarding, admin controls, audit log foundation, auth-specific rate limits, and the start of OpenAPI generation.
