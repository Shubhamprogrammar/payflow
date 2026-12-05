# Database design

> Phase 1 establishes the database **foundation and conventions**. Collections are designed and added in the phase that owns them. This document grows with each phase.

## Engine and topology

- **MongoDB 8.0** running as a **replica set**. Multi-document transactions require a replica set (or sharded cluster).
- Local: single-node replica set `rs0` in Docker Compose (`docker/mongo/init-replica-set.js` initiates it idempotently from the healthcheck).
- Production: MongoDB Atlas (replica set by default).
- `connectMongo` runs `hello` at startup and **refuses to start** against a standalone server (`assertTransactionsSupported`).

### Connecting from the host

The replica-set member is advertised as `mongo:27017`, which only resolves inside the Compose network. From the host, connect with `directConnection=true`:

```text
mongodb://127.0.0.1:27018/payflow?directConnection=true
```

Inside Compose: `mongodb://mongo:27017/payflow?replicaSet=rs0`.

## Connection settings (`src/infrastructure/database/mongo.ts`)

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

## Transactions (`src/infrastructure/database/transaction.ts`)

Use cases receive a `TransactionRunner`:

```ts
type TransactionRunner = <T>(work: (session: ClientSession) => Promise<T>) => Promise<T>;
```

It wraps `connection.transaction()` with `readConcern: snapshot`, `writeConcern: majority` and `readPreference: primary`. The driver retries the whole callback on `TransientTransactionError`, including write conflicts, and retries the commit on `UnknownTransactionCommitResult`.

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

## Planned collections (by phase)

| Phase | Collections                                                                                   |
| ----- | --------------------------------------------------------------------------------------------- |
| 2     | `users`, `sellers`, `auditLogs`                                                               |
| 3     | `stores`, `products`, `carts`, `entitlements` (schema), `bookings` (slots)                    |
| 4     | `checkouts`, `orders`, `inventoryReservations`, `bookings`, `commissionRules`, `outboxEvents` |
| 5–6   | `payments`, `paymentAttempts`, `idempotencyRecords`, `paymentProviderConfigs`                 |
| 7     | `webhookEvents`, `refunds`, `notifications`                                                   |
| 8     | `ledgerAccounts`, `ledgerJournals`, `ledgerEntries`, `sellerBalances`                         |
| 9     | `settlements`, `transfers`, `reconciliationRuns`, `reconciliationItems`                       |
