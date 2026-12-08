# Database design

> Phase 1 establishes the database **foundation and conventions**. Collections are designed and added in the phase that owns them. This document grows with each phase.

## Engine and topology

- **MongoDB 8.2** running as a **replica set** (the Compose image was bumped from 8.0 in Phase 3: `mongo:8.0` refuses to start on Linux kernel ≥ 6.19, see SERVER-121912). Multi-document transactions require a replica set (or sharded cluster).
- Local: single-node replica set `rs0` in Docker Compose (`docker/mongo/init-replica-set.js` initiates it idempotently from the healthcheck).
- Production: MongoDB Atlas (replica set by default).
- `connectDB` runs `hello` at startup and **refuses to start** against a standalone server (`checkReplicaSet`).

### Connecting from the host

The replica-set member is advertised as `mongo:27017`, which only resolves inside the Compose network. From the host, connect with `directConnection=true`:

```text
mongodb://127.0.0.1:27018/payflow?directConnection=true
```

Inside Compose: `mongodb://mongo:27017/payflow?replicaSet=rs0`.

## Connection settings (`src/config/db.ts`)

| Option                     | Value      | Why                                                       |
| -------------------------- | ---------- | --------------------------------------------------------- |
| `writeConcern`             | `majority` | Acknowledged writes survive primary failover              |
| `readPreference`           | `primary`  | Financial reads must not be stale                         |
| `retryWrites`              | `true`     | Safe automatic retry of single writes on transient errors |
| `sanitizeFilter`           | `true`     | Neutralises `$`-operators injected through filter values  |
| `autoIndex`                | non-prod   | Production index builds are an explicit operational step  |
| `serverSelectionTimeoutMS` | `10000`    | Fail fast at startup when the database is unreachable     |

### `sanitizeFilter` and trusted operators

With `sanitizeFilter`, any object containing `$`-prefixed keys inside a query filter is wrapped in `$eq`. This applies to user input, which is the point, and also to operators written in our own code. Repositories must mark intentional operators:

```ts
import mongoose from "mongoose";
Product.find({ priceAmountPaise: mongoose.trusted({ $gte: min, $lte: max }) });
```

Update documents (`$set`, `$inc`) are not filters and are unaffected. The integration test `enables sanitizeFilter against query-selector injection` demonstrates both behaviours.

## Transactions (`src/config/db.ts`)

Services call `runInTransaction`:

```ts
const order = await runInTransaction(async (session) => {
  // every query gets { session }
});
```

It wraps `mongoose.connection.transaction()` with `readConcern: snapshot`, `writeConcern: majority` and `readPreference: primary`. The driver retries the whole callback on `TransientTransactionError`, including write conflicts, and retries the commit on `UnknownTransactionCommitResult`.

Rules:

1. Pass `session` to **every** operation inside the callback, and await all of them.
2. **Never call external services inside a transaction.** The callback may run more than once. Record intent (an outbox event) inside the transaction and perform the external call afterwards.
3. Keep transactions short: no long loops, no user-facing waits.

Integration tests verify commit, rollback on thrown errors, rollback on a unique-index violation mid-transaction, and that 10 concurrent conflicting transactions all apply exactly once.

## Money and rates

- **Amounts are integers in the currency's minor unit** (`amountPaise`). There is no floating-point arithmetic on money anywhere.
- `Money = { amountPaise: number; currency: "INR" | "USD" }`. `MAX_AMOUNT_MINOR = 10^13`, so every intermediate product computed in BigInt stays exact.
- **Rates are basis points** (integer, 1000 bps = 10%).
- `src/utils/money.ts` provides `createMoney`, `addMoney`, `subtractMoney`, `sumMoney`, `applyBasisPoints` (explicit rounding mode, symmetric for reversals) and `allocateProportionally` (largest-remainder method, always conserves the total).
- Stored documents will hold `amountPaise` and `currency` as separate validated fields (integer validator on the schema).

## Conventions for upcoming collections

These apply to every collection added in later phases:

- `timestamps: true` on all schemas; financial records additionally carry immutable business timestamps (e.g. `postedAt`).
- `strict: true`; unknown fields are never persisted.
- ObjectId references with explicit `ref`; tenant/owner fields (`sellerId`, `customerId`) are indexed and always part of ownership-scoped queries.
- **Unique indexes guard every "exactly once" invariant**: provider event ids, idempotency keys, ledger journal source references, settlement batch keys.
- Status changes use **conditional updates** (`findOneAndUpdate({ _id, status: expected }, ...)`) so state machines cannot be bypassed under concurrency.
- Inventory decrements use conditional atomic updates (`{ available: { $gte: qty } }` + `$inc`), never read-modify-write.
- Posted ledger entries and order snapshots are append-only; corrections are new reversal records.

## Phase 2 collections

### `users` (`models/user.model.ts`)

| Field               | Type                                               | Notes                                                                                             |
| ------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `email`             | string, **unique**, lowercase, trimmed             | Case-insensitive uniqueness by normalising on write                                               |
| `name`              | string (≤100)                                      |                                                                                                   |
| `passwordHash`      | string, `select: false`                            | Argon2id. Never returned unless a query asks for `+passwordHash`                                  |
| `role`              | `CUSTOMER` \| `SELLER` \| `ADMIN` \| `SUPER_ADMIN` | Always `CUSTOMER` on sign-up                                                                      |
| `status`            | `ACTIVE` \| `SUSPENDED`                            |                                                                                                   |
| `emailVerifiedAt`   | date \| null                                       |                                                                                                   |
| `passwordChangedAt` | date \| null                                       | Informational                                                                                     |
| `tokensValidAfter`  | date \| null                                       | Access tokens with `iat` before this are rejected (password change/reset, logout-all, suspension) |
| `lastLoginAt`       | date \| null                                       |                                                                                                   |

Indexes: `{ email: 1 }` unique; `{ role: 1, status: 1, createdAt: -1 }` (admin list).

### `sessions` (`models/session.model.ts`)

One document per refresh token. Only `sha256(token)` is stored.

| Field             | Notes                                                                     |
| ----------------- | ------------------------------------------------------------------------- |
| `userId`          | ref `User`                                                                |
| `familyId`        | UUID shared by all tokens of one login (rotation chain)                   |
| `tokenHash`       | **unique**                                                                |
| `expiresAt`       | **TTL index** (`expireAfterSeconds: 0`): MongoDB deletes expired sessions |
| `usedAt`          | Set atomically when the token is exchanged (rotation gate)                |
| `revokedAt`       | Logout, reuse detection, password reset, suspension                       |
| `userAgent`, `ip` | For the user's own information / investigations                           |

Indexes: `tokenHash` unique, `expiresAt` TTL, `{ userId: 1, revokedAt: 1 }`, `{ familyId: 1 }`.

Rotation is a single conditional `findOneAndUpdate({ tokenHash, usedAt: null, revokedAt: null, expiresAt > now }, { $set: { usedAt: now } })`, so of N concurrent refreshes with the same token exactly one wins (tested).

### `authTokens` (`models/auth-token.model.ts`)

One-time email tokens: `type` (`EMAIL_VERIFICATION` \| `PASSWORD_RESET`), `tokenHash` (**unique**), `expiresAt` (**TTL**), `usedAt`. Consumed with the same conditional-update pattern. Issuing a new token marks the user's previous unused tokens of that type as used. Index `{ userId: 1, type: 1, usedAt: 1 }`.

> `sessions` and `authTokens` are not in the brief's collection list; they are the storage the refresh-token and email-link features need.

### `sellers` (`models/seller.model.ts`)

`userId` (**unique**, one profile per user), `businessName`, `businessType` (`INDIVIDUAL`/`PARTNERSHIP`/`COMPANY`), `phone` (E.164), `country` (ISO-2), `description`, `status` (`PENDING`/`APPROVED`/`REJECTED`/`SUSPENDED`), `rejectionReason`, `reviewedBy`, `reviewedAt`. Index `{ status: 1, createdAt: 1 }` (review queue). KYC documents and payout account details arrive with stores and settlements (Phases 3 and 9).

Approval is one transaction: `Seller {status: PENDING → APPROVED}` and `User {role: CUSTOMER → SELLER, status: ACTIVE}`, both conditional, plus the audit row.

### `auditLogs` (`models/audit-log.model.ts`)

`actorId` (null for system/anonymous), `action`, `targetType`, `targetId`, `metadata`, `ip`, `requestId`, `createdAt` (no `updatedAt`). Mongoose `pre` hooks reject every update/delete query, so the application can only append. Indexes: `{ actorId: 1, createdAt: -1 }`, `{ targetType: 1, targetId: 1, createdAt: -1 }`, `{ action: 1, createdAt: -1 }`.

When an audited change runs in a transaction, the audit row is written in the same transaction, so a rolled-back change never leaves an audit entry.

## Phase 3 collections

### `stores` (`models/store.model.ts`)

`sellerId`, `ownerUserId`, `name`, `slug` (**unique**, lowercase, never changes), `description`, `logo { publicId, url, width, height }`, `supportEmail`, `address { line1, line2, city, state, postalCode, country }`, `status` (`ACTIVE`/`INACTIVE`/`SUSPENDED`), `suspendedReason`. Indexes `{ sellerId: 1, createdAt: -1 }`, `{ status: 1, createdAt: -1 }`. At most 5 stores per seller (checked in the service).

### `products` (`models/product.model.ts`)

One collection for all three types. Common fields: `storeId`, `sellerId`, `ownerUserId`, `type` (**immutable**: `PHYSICAL`/`DIGITAL`/`SERVICE`), `title`, `slug` (unique per store), `description`, `category`, `tags`, `images [{ publicId, url, width, height }]` (≤ 8), `currency`, `pricePaise` (the lowest price, kept for sorting and price filters), `status` (`DRAFT`/`PUBLISHED`/`ARCHIVED`/`BLOCKED`), `blockedReason`, `publishedAt`, `storeVisible`. Exactly one type block is set:

- `physical.variants[]`: `sku` (uppercase), `title`, `options [{ name, value }]`, `pricePaise`, `compareAtPricePaise`, `onHand`, `reserved`, `available`, `weightGrams`; plus `physical.shipping` (dimensions, `processingDays`, flat `chargePaise`).
- `digital`: `pricePaise`, `compareAtPricePaise`, `file { publicId, fileName, mimeType, bytes, sha256, uploadedAt }`, `downloadLimit`, `accessDays`.
- `service`: `pricePaise`, `compareAtPricePaise`, `location`, `timezone` (IANA), `weekly [{ day, start, end }]`, `durationMinutes`, `bufferMinutes`, `capacity`, `bookingWindowDays`, `minNoticeMinutes`, `blockedDates`.

**Stock invariant:** `available = onHand - reserved`, all ≥ 0. Every stock change is one conditional update (`$inc` on all three fields with an `$elemMatch` guard and the positional `$`), so two concurrent changes can never take stock below zero or below what is reserved. `reserved` is only changed by checkout (Phase 4).

**`storeVisible`** is a copy of "store is `ACTIVE` and seller is `APPROVED`". It lets the public catalogue filter with one indexed field instead of joining stores and sellers. It is rewritten for all products of a store/seller **in the same transaction** that changes the store's or seller's status.

Indexes: weighted text index `product_text` (title 10, tags 5, description 1); `{ status, storeVisible, category, pricePaise }` and `{ status, storeVisible, createdAt: -1 }` for the catalogue; `{ storeId, status }`; `{ sellerId, createdAt: -1 }`; **unique** `{ sellerId, physical.variants.sku }` (partial: only physical products), so a seller cannot reuse a SKU even under concurrent requests.

### `carts` (`models/cart.model.ts`)

`userId` (**unique**, one cart per user), `currency` (null when empty), `items [{ productId, type, sku, slotStart, quantity, addedAt }]`. No prices are stored: the cart is priced from current product data on every read. `optimisticConcurrency: true`, so two concurrent edits of the same cart cannot overwrite each other (the second one gets `409`).

## Phase 4 collections

`products` gained `taxRateBps` (GST included in the price, 0–4000, default 0).

### `checkouts` (`models/checkout.model.ts`)

`userId`, `status` (`PENDING_PAYMENT`/`PAID`/`EXPIRED`/`CANCELLED`), `currency`, `couponCodes`, `shippingAddress` (snapshot), `totals` (**immutable**: items subtotal, discount, shipping, total, tax, commission, seller net), `orderIds`, `expiresAt`, `closedAt`. Indexes: **unique partial** `{ userId }` where `status = PENDING_PAYMENT` (one open checkout per user, enforced by the database), `{ userId, createdAt: -1 }`, `{ status, expiresAt }` (expiry sweep).

### `orders` (`models/order.model.ts`)

One per store per checkout. `orderNumber` (**unique**), `checkoutId`, `customerId`, `sellerId`, `storeId`, `storeName`, `currency`, `status`, `items[]` (product, type, title, sku/variant or slot, quantity, unit price, gross, discount, net, `taxRateBps`, taxable, tax, `commissionBps`, commission, shipping), `coupon { code, discountPaise }`, `shippingAddress`, `totals`, `closedAt`. Everything except `status`/`closedAt` is `immutable: true`: Mongoose drops changes to the snapshot (tested). Indexes: `{ customerId, createdAt: -1 }`, `{ sellerId, createdAt: -1 }`, `{ storeId, status, createdAt: -1 }`, `{ checkoutId }`, `{ status, createdAt: -1 }`.

### `inventoryReservations` (`models/inventory-reservation.model.ts`)

`checkoutId`, `orderId`, `productId`, `sku`, `quantity`, `status` (`HELD`/`CONFIRMED`/`RELEASED`), `expiresAt`, `releasedAt`, `releaseReason`. **Unique** `{ checkoutId, productId, sku }`. While `HELD`, the units are counted in the variant's `reserved`. Holding is one conditional update on the product (`$elemMatch { sku, available ≥ qty }` → `$inc reserved +q, available −q`). Releasing first flips the reservation `HELD → RELEASED` with a conditional update, and only if that matched gives the units back, so a release can never run twice.

### `bookings` and `bookingSlots` (`models/booking.model.ts`, `models/booking-slot.model.ts`)

`bookings`: `checkoutId`, `orderId`, `customerId`, `sellerId`, `storeId`, `productId`, `slotStart`, `slotEnd`, `status` (`HELD`/`CONFIRMED`/`RELEASED`), `expiresAt`, release fields. **Unique** `{ checkoutId, productId, slotStart }`.

`bookingSlots`: one counter per `{ productId, slotStart }` (**unique**) with `booked`. Taking a place: upsert the counter with `$setOnInsert { booked: 0 }`, then `$inc booked +1` only where `booked < capacity`. Releasing decrements only where `booked ≥ 1`. The public slots endpoint shows `capacity − booked`.

### `coupons` (`models/coupon.model.ts`)

`storeId`, `sellerId`, `ownerUserId`, `code` (**unique**, uppercase), `kind` (`PERCENT`/`FLAT`), `percentBps`, `maxDiscountPaise`, `amountPaise`, `currency`, `minOrderPaise`, `startsAt`, `expiresAt`, `usageLimit`, `used`, `active`. `used` is changed only by conditional `$inc` (`$expr: usageLimit = null or used < usageLimit`), so it can never pass the limit even under concurrent checkouts.

### `commissionRules` (`models/commission-rule.model.ts`)

`scope` (`GLOBAL`/`CATEGORY`/`SELLER`, immutable), `category`, `sellerId`, `rateBps` (0–5000), `active`, `note`, `createdBy`. **Unique partial** `{ scope, category, sellerId }` where `active = true`: one active rule per target.

### `outboxEvents` (`models/outbox-event.model.ts`)

`type` (`checkout.created`, `checkout.expired`, `checkout.cancelled`), `aggregateType`, `aggregateId`, `payload`, `status` (`PENDING`/`PUBLISHED`), `attempts`, `publishedAt`. Written in the same transaction as the change. No publisher yet: it arrives with the first consumer (notifications/ledger), and will deliver the waiting events then.

## Phase 5 collections

`checkouts` gained `paymentId`, `paymentStartedAt` (once set, only the worker expires the checkout, after asking the provider), `capturingProviderPaymentId` (the capture lock: while set, `releaseCheckout` will not match the checkout, so it cannot expire, be cancelled or be replaced) and `paidAt`. `orders` gained `paidAt`; `inventoryReservations` and `bookings` gained `confirmedAt`.

### `payments` (`models/payment.model.ts`)

One per checkout: `checkoutId` (**unique**), `userId`, `provider` (`RAZORPAY`), `amountPaise` and `currency` (copied from the checkout, **immutable**), `status` (see the state table in the API spec), `providerOrderId` (**unique partial**, set once), `orderClaimedAt` (stops two requests creating two provider orders), `capturedProviderPaymentId`, `method`, `lastError { code, description }`, `authorizedAt`, `capturedAt`, `failedAt`, `cancelledAt`, `lastReconciledAt`. Indexes: `{ userId, createdAt: -1 }`, `{ status, createdAt: -1 }`. Every status change is a conditional update whose filter is the list of statuses allowed to move to the new one (`statusesThatCanBecome`).

### `paymentAttempts` (`models/payment-attempt.model.ts`)

One per provider payment (`pay_...`): `paymentId`, `checkoutId`, `provider`, `providerPaymentId` (**unique**), `providerOrderId`, `status` (`CREATED`/`AUTHORIZED`/`CAPTURED`/`FAILED`/`REFUNDED`, the provider's view), `amountPaise`, `currency`, `method`, `errorCode`, `errorDescription`, `notCapturedReason` (`CHECKOUT_CLOSED`, `AMOUNT_MISMATCH`, `ANOTHER_PAYMENT_IN_PROGRESS`, `CAPTURE_REFUSED`), `refundRequired` (partial index: money captured for a checkout that had closed, for Phase 7), `lastSyncedAt`. Upserted on every verify or reconcile.

### `downloadGrants` (`models/download-grant.model.ts`)

One per paid digital order item: `orderId`, `orderItemId` (**unique**), `customerId`, `productId`, `downloadLimit` (copied from the product, null = unlimited), `downloadsUsed`, `lastDownloadedAt`. A download is one conditional `$inc` (`$expr: limit = null or used < limit`), so the limit holds under concurrent clicks.

`outboxEvents` gained `payment.captured` and `payment.refund_required`.

## Phase 6 collections

`payments`: `provider` is now `RAZORPAY` or `STRIPE` and may change while no order can be charged (switch-provider). New `providerOrders [{ provider, orderId, status (OPEN | ABANDONED), createdAt, abandonedAt }]` keeps every order ever made for the payment, so money on an old order is never missed; `providerOrderId` is the current one. New indexes: `{ "providerOrders.orderId": 1 }`, `{ status, authorizedAt }` (stuck-payment worker). `paymentAttempts.notCapturedReason` gained `ORDER_ABANDONED`. `outboxEvents` gained `payment.provider_switched`.

### `paymentProviderConfigs` (`models/payment-provider-config.model.ts`)

One per provider (`provider` **unique**), created with defaults the first time it is read: `enabled`, `priority` (0–1000, lower first), `currencies`, `countries` (empty = all), `methods`, `updatedBy`, and `health { consecutiveFailures, lastFailureAt, lastSuccessAt, lastError, openedUntil }` (the circuit breaker; shared by every API instance because it lives in MongoDB). Failures are counted with `$inc`; a success clears them with one conditional update only when they are non-zero.

### `idempotencyRecords` (`models/idempotency-record.model.ts`)

`userId`, `scope` (e.g. `payments.start`), `key`, `requestHash` (SHA-256 of the body and path params with sorted keys), `status` (`IN_PROGRESS` / `COMPLETED`), `responseStatus`, `responseBody`, `lockedUntil` (an `IN_PROGRESS` record whose lock ran out may be taken over), `expiresAt`. **Unique** `{ userId, scope, key }` makes the reservation atomic (insert, or a duplicate-key error → read the existing one); **TTL** index on `expiresAt` deletes records after `IDEMPOTENCY_TTL_HOURS`. Nothing is kept in memory, so it works across API instances.

## Phase 7 collections

`orders` gained `refundPendingPaise` (reserved by open refunds), `refundedPaise`, `refundedAt` and the statuses `PARTIALLY_REFUNDED` / `REFUNDED`; the invariant `refundPendingPaise + refundedPaise ≤ totals.totalPaise` is enforced by a conditional `$inc` (`$expr`). `payments` gained `refundedPaise`, `refundedAt` (statuses `PARTIALLY_REFUNDED` / `REFUNDED` are now used). `downloadGrants` gained `revokedAt` (set on a full refund). `paymentAttempts` gained `refundId` (the RECOVERY refund made for a `refundRequired` attempt). `outboxEvents` gained `refund.requested`, `refund.approved`, `refund.rejected`, `refund.cancelled`, `refund.succeeded` (with the commission split), `refund.failed`.

### `refunds` (`models/refund.model.ts`)

`kind` (`ORDER` / `RECOVERY`), `paymentId`, `checkoutId`, `customerId`, `orderId` / `sellerId` / `storeId` (ORDER), `attemptId` (RECOVERY; **unique partial**: one recovery refund per attempt), `provider`, `providerPaymentId` (the captured provider payment), `amountPaise` and `currency` (immutable), `reason`, `note`, `status`, `requestedBy`, `decidedBy`, `decidedAt`, `decisionNote`, `providerRefundId` (**unique partial**), `providerStatus`, `submitAttempts`, `lastSubmittedAt`, `lastSyncedAt`, `lastError`, `commissionReversalPaise`, `sellerAdjustmentPaise`, `succeededAt`, `failedAt`. Indexes: `{ customerId, createdAt: -1 }`, `{ sellerId, status, createdAt: -1 }`, `{ orderId, createdAt }`, `{ providerPaymentId }`, `{ status, updatedAt }` (refund job). Our refund id is sent to the provider as the receipt, so a refund whose reply was lost can be found again. See [refund-engine.md](refund-engine.md).

### `webhookEvents` (`models/webhook-event.model.ts`)

The inbox: `provider`, `eventId` (**unique with provider**: duplicates are dropped), `type`, `object` (`PAYMENT` / `REFUND` / `OTHER`), `providerOrderId`, `providerPaymentId`, `providerRefundId`, `refundReceipt`, `payloadHash` (SHA-256 of the raw body), `occurredAt`, `status` (`RECEIVED` / `PROCESSED` / `IGNORED` / `DEAD`), `duplicates`, `attempts`, `replays`, `lastError`, `result`, `processedAt`. Index `{ status, updatedAt }` for the sweep. The provider's payload (customer email, phone, card details) is deliberately not stored. See [webhook-flow.md](webhook-flow.md).

## Phase 8 collections

Design and rules: [ledger-design.md](ledger-design.md). `refunds` gained `taxReversalPaise`. `outboxEvents` gained `lastError` and is now consumed (status `PUBLISHED`, `publishedAt`, `attempts`) by the ledger publisher; `payment.captured` and `payment.refund_required` payloads gained `feePaise`. `orders.totals.sellerNetPaise` now means total − GST − commission (new orders; older test/dev orders keep the old value).

The three ledger collections are **append-only**: the `appendOnly` middleware (`models/append-only.ts`) refuses updates, deletes, replaces, bulk writes and re-saves through mongoose. Corrections are reversal journals.

### `ledgerAccounts` (`models/ledger-account.model.ts`)

`code` (chart of accounts in `config/constants.ts` `LEDGER_ACCOUNTS`), `type` (`ASSET` / `LIABILITY` / `REVENUE` / `EXPENSE`), `currency`, `sellerId` (only for `SELLER_PAYABLE`), `name`. **Unique** `{ code, currency, sellerId }`. No stored balance: it is always summed from the entries.

### `ledgerJournals` (`models/ledger-journal.model.ts`)

`key` (**unique**, `<KIND>:<source id>`: a source is posted once), `kind`, `currency`, `totalPaise` (= debits = credits), `lineCount`, `description`, `sourceType` + `sourceId` (required), `eventId` (the outbox event), `reversalOf` (**unique partial**: reversed at most once), `postedBy` (null = system), `reason`, `postedAt`. Indexes: `{ sourceType, sourceId }`, `{ kind, postedAt: -1 }`, `{ postedAt: -1 }`.

### `ledgerEntries` (`models/ledger-entry.model.ts`)

One line: `journalId`, `accountId`, and copies of `accountCode`, `accountType`, `kind`, `currency` (reports need no joins), `side` (`DEBIT` / `CREDIT`), `amountPaise` (≥ 1), `sellerId` and `orderId` (whose order the line is about, also on commission and tax lines), `postedAt`. Indexes: `{ journalId }`, `{ accountId, postedAt: -1 }`, `{ sellerId, currency, postedAt: -1 }`, `{ orderId }`, `{ accountCode, currency, postedAt: -1 }`.

### `sellerBalances` (`models/seller-balance.model.ts`)

Projection of each seller's `SELLER_PAYABLE`: `sellerId`, `currency` (**unique together**), `balancePaise`, `creditsPaise`, `debitsPaise`, `entryCount`, `lastPostedAt`. Moved by `$inc` in the posting transaction; verified against and rebuilt from the entries on demand. Never the source of truth.

## Phase 9 collections

Design and rules: [settlement-engine.md](settlement-engine.md), [reconciliation.md](reconciliation.md). `sellers` gained `routeAccountId` (Razorpay linked account, `acc_...`) and `payoutHold` (`{ reason, by, at }` or null). The ledger gained the `SETTLEMENT_CLEARING` account and the `PAYOUT_INITIATED` / `PAYOUT_PROCESSED` / `PAYOUT_FAILED` / `PAYOUT_REVERSED` journal kinds (key `<KIND>:<transfer id>`).

### `settlements` (`models/settlement.model.ts`)

One payout batch: `key` (**unique**: `SCHEDULED:<local date>` or `MANUAL:<id>`, so the job's batch of a day exists once), `trigger`, `createdBy`, `status` (`PROCESSING` / `COMPLETED` / `COMPLETED_WITH_FAILURES`), the rules it was made with (`minPayoutPaise`, `holdDays`, `cutoffAt`), `totals` per currency, `skipped` (seller, currency, reason, amount), `counts` per transfer status, `completedAt`. Indexes `{ createdAt: -1 }`, `{ status, createdAt: -1 }`.

### `transfers` (`models/transfer.model.ts`)

Money to one seller in one batch: `settlementId`, `sellerId`, `currency`, `amountPaise` (≥ 1), `rail`, `accountId` (all immutable), `status`, `openKey` (`<sellerId>:<currency>` while `CALCULATED`/`INITIATED`, then null; **unique partial**: a seller is never in two open payouts), `providerTransferId` (**unique partial with rail**), `providerStatus`, `submitAttempts`, `lastSubmittedAt`, `lastSyncedAt`, `lastError`, and one timestamp per status. Indexes `{ settlementId }`, `{ sellerId, createdAt: -1 }`, `{ status, lastSyncedAt }` (the verify job), `{ createdAt: -1 }`.

### `simulatedTransfers` (`models/simulated-transfer.model.ts`)

The payout simulator's own side, playing a real rail: `providerTransferId` and `receipt` (both **unique**: a re-send returns the first), `accountId`, `amountPaise`, `currency`, `status` (`PENDING` / `PROCESSED` / `FAILED` / `REVERSED`), `settled`, `processedAt`, `settledAt`. Reconciliation compares `transfers` against it the same way it does against Razorpay.

### `reconciliationRuns` (`models/reconciliation-run.model.ts`)

`from`, `to`, `trigger`, `triggeredBy`, `status` (**unique partial on `RUNNING`**: one run at a time), `checked` per kind, `issues` per issue, `failures` (what could not be checked; the API calls it `errors`, but mongoose reserves that path name), `startedAt`, `finishedAt`.

### `reconciliationItems` (`models/reconciliation-item.model.ts`)

One finding, immutable except for its handling: `runId`, `kind`, `issue`, `provider`, `internalId`, `providerId`, both amounts and states, `currency`, `providerFeePaise`, `detail`; then `status` (`OPEN` / `RESOLVED` / `IGNORED`), `reprocessedAt`, `reprocessResult`, `resolvedBy`, `resolvedAt`, `note`. Indexes `{ runId, kind, issue }`, `{ status, createdAt: -1 }`, `{ internalId }`.

## Phase 10 changes

- `downloadGrants` gained `expiresAt` (payment time + the product's `accessDays`, null = no time limit, immutable). Grants made before it have no field and are treated as unlimited.
- **Indexes in production:** the API runs with `MONGODB_AUTO_INDEX=false`. `npm run db:indexes` (`node dist/scripts/sync-indexes.js` in the image, Render's `preDeployCommand`) creates every collection and every declared index, and lists, but never drops, indexes no schema declares. Run it before a version that adds an index takes traffic: unique indexes guard money (idempotency keys, journal keys, open payouts).

## Bookings, notifications and analytics

- `bookings` gained:
  - `status` values `CANCELLED`, `COMPLETED` and `NO_SHOW` (now `BOOKING_STATUSES`)
  - `orderItemId` (its order line, set at checkout; order lines now get their `_id` up front)
  - `rescheduleCount` and `history` (`[{ fromStart, toStart, by, at }]`)
  - `cancelledAt`, `cancelledBy`, `cancelReason`, `refundId`
  - `completedAt`, `completedBy`, `noShowAt`
  - index `{ status, slotEnd }` for the auto-complete job.

  See [bookings.md](bookings.md).

- `refunds.reason` gained `BOOKING_CANCELLED` (system-set).
- `users` gained `notifyByEmail` (default true).
- `outboxEvents` gained `notifiedAt`, `notifyAttempts`, `notifyError` (the notification job's own progress) and index `{ notifiedAt, createdAt }`. New event types:
  - `booking.cancelled`, `booking.rescheduled`, `booking.completed`, `booking.no_show`
  - `payout.processed`, `payout.failed` (written in the transfer's transaction)
  - `seller.approved`, `seller.rejected`

  The ledger publisher marks them published without journals.

### `notifications` (`models/notification.model.ts`)

`userId`, `type`, `title`, `body`, `link`, `sourceEventId` (all immutable), `readAt`, and `email: { status (PENDING / SENT / FAILED / SKIPPED), attempts, nextAttemptAt (also the sending lock), sentAt, lastError }`. **Unique partial** `{ sourceEventId, userId, type }` (an event notifies each person once). Indexes `{ userId, createdAt: -1 }`, `{ userId, readAt }`, `{ "email.status", "email.nextAttemptAt" }`. See [notifications.md](notifications.md).

Analytics adds no collection: it aggregates `orders`, `refunds`, `bookings`, `paymentAttempts`, `transfers`, `users` and `sellers` ([analytics.md](analytics.md)).

## Planned collections (by phase)

| Phase | Collections                                                                                                              |
| ----- | ------------------------------------------------------------------------------------------------------------------------ |
| 2 ✅  | `users`, `sessions`, `authTokens`, `sellers`, `auditLogs`                                                                |
| 3 ✅  | `stores`, `products`, `carts` (entitlements and bookings moved to Phase 4 with orders)                                   |
| 4 ✅  | `checkouts`, `orders`, `inventoryReservations`, `bookings`, `bookingSlots`, `coupons`, `commissionRules`, `outboxEvents` |
| 5 ✅  | `payments`, `paymentAttempts`, `downloadGrants`                                                                          |
| 6 ✅  | `idempotencyRecords`, `paymentProviderConfigs`                                                                           |
| 7 ✅  | `webhookEvents`, `refunds` (`notifications` deferred: refund and payment events wait in the outbox)                      |
| 8 ✅  | `ledgerAccounts`, `ledgerJournals`, `ledgerEntries`, `sellerBalances`                                                    |
| 9 ✅  | `settlements`, `transfers`, `simulatedTransfers`, `reconciliationRuns`, `reconciliationItems`                            |
| Later | `notifications` ✅ (above); analytics read models if the live aggregations get slow                                      |
