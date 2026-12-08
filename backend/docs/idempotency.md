# Idempotency

This doc explains how a retried request avoids running a money-moving operation twice (Phase 6). Code: `middlewares/idempotency.middleware.ts`, `services/idempotency.service.ts`, `models/idempotency-record.model.ts`.

## Where it applies

| Endpoint                                  | `Idempotency-Key` | Scope                      |
| ----------------------------------------- | ----------------- | -------------------------- |
| `POST /payments`                          | required          | `payments.start`           |
| `POST /payments/mine/:id/switch-provider` | required          | `payments.switch-provider` |
| `POST /refunds`                           | required          | `refunds.request`          |
| `POST /refunds/issue`                     | required          | `refunds.issue`            |
| `POST /ledger/journals`                   | required          | `ledger.adjust`            |
| `POST /ledger/journals/:id/reverse`       | required          | `ledger.reverse`           |
| `POST /checkout`                          | optional          | `checkout.create`          |

The key is 8–128 characters of `[A-Za-z0-9_-]`; a UUID is recommended. Keys belong to the signed-in user and the endpoint, so two users can't collide.

## How it works

1. **Reserve.** Insert `{ userId, scope, key, requestHash, status: IN_PROGRESS, lockedUntil: now + 60 s }`. A unique index on `{ userId, scope, key }` makes this atomic. `requestHash` is the SHA-256 of the body and path params, with keys sorted, so key order doesn't matter.
2. If the key already exists:
   - **Different hash:** `422 IDEMPOTENCY_CONFLICT`.
   - **`COMPLETED`:** replay the stored status and body with `Idempotent-Replayed: true`. The handler doesn't run.
   - **`IN_PROGRESS` and still locked:** `409`, try again shortly.
   - **`IN_PROGRESS` with an expired lock:** the earlier request died, so this one takes it over.
3. **Run** the handler. The answer is **saved before it is sent**, so a retry that arrives right after the response already finds it.
4. **Only final answers are stored:** any status below 500 except `409` and `429`. A `5xx`, `409` or `429` frees the key, so the client can retry with the same key and the operation really runs again.
5. **No secrets are stored:** every `clientSecret` in the answer (Stripe's PaymentIntent secret) is saved as null. A replay returns null there, and the browser starts again with a new key, which fetches a fresh secret for the same PaymentIntent (Phase 10).
6. **Expiry:** a TTL index on `expiresAt` deletes records after `IDEMPOTENCY_TTL_HOURS` (default 24).

Nothing is kept in memory, so this works across any number of API instances.

## A second layer

The HTTP layer isn't the only guard. The operations underneath are idempotent by design:

- one payment per checkout (unique index)
- provider orders created under a claim
- provider `Idempotency-Key`s on Stripe calls
- refunds reserved with a conditional `$inc` and found again by receipt
- ledger journals keyed by their source (`CAPTURE:<paymentId>`, `REVERSAL:<journalId>`…)

So even a request that loses its key after a crash can't charge or refund twice.

Tests: `tests/integration/payment-orchestration.test.ts` covers:

- a duplicate request
- 4 concurrent requests with the same key run once
- the same key with a different payload gets `422`
- a missing key gets `400`
- the key is freed after a `503`
- a checkout replay

`tests/integration/refunds.test.ts` covers a refund replay.
