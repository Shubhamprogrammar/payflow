# Database design

> Phase 1 establishes the database **foundation and conventions**. Collections are designed and added in the phase that owns them. This document grows with each phase.

## Engine and topology

- **MongoDB 8.0** running as a **replica set**. Multi-document transactions require a replica set (or sharded cluster).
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

## Planned collections (by phase)

| Phase | Collections                                                                                   |
| ----- | --------------------------------------------------------------------------------------------- |
| 2 ✅  | `users`, `sessions`, `authTokens`, `sellers`, `auditLogs`                                     |
| 3     | `stores`, `products`, `carts`, `entitlements` (schema), `bookings` (slots)                    |
| 4     | `checkouts`, `orders`, `inventoryReservations`, `bookings`, `commissionRules`, `outboxEvents` |
| 5–6   | `payments`, `paymentAttempts`, `idempotencyRecords`, `paymentProviderConfigs`                 |
| 7     | `webhookEvents`, `refunds`, `notifications`                                                   |
| 8     | `ledgerAccounts`, `ledgerJournals`, `ledgerEntries`, `sellerBalances`                         |
| 9     | `settlements`, `transfers`, `reconciliationRuns`, `reconciliationItems`                       |
