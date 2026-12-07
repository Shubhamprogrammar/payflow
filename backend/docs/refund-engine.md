# Refund engine

How money goes back to customers (Phase 7). Code: `services/refund.service.ts`, `controllers/refund.controller.ts`, `routes/refund.routes.ts`, `jobs/refund.job.ts`, `utils/refund-split.ts`, `models/refund.model.ts`.

## Kinds

| Kind       | What                                                                                                                                                             | Created by                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `ORDER`    | Part or all of one order (one store's part of a checkout). Several partial refunds per order are allowed.                                                        | Customer request, or an admin directly      |
| `RECOVERY` | A whole provider payment we could not honour: money captured for a checkout that had already closed, or on an abandoned order (`paymentAttempts.refundRequired`) | The refund job, on its own, one per attempt |

## Lifecycle

```text
customer asks ─▶ REQUESTED ──seller/admin approves──▶ APPROVED ──claim──▶ PROCESSING ──▶ SUCCEEDED
                    │                                    ▲                    │
                    ├─ seller/admin rejects ─▶ REJECTED   │                    └──▶ FAILED ──admin retry──┘
                    └─ customer cancels ────▶ CANCELLED   │
admin issues ─────────────────────────────────────────────┘   (RECOVERY refunds also start APPROVED)
```

Every move is a conditional update on the current status (`findOneAndUpdate({ _id, status: <from> })`), so two people or two workers can never both move the same refund.

| Who                          | Can                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Customer (`refunds:request`) | Ask on their own paid order within `REFUND_WINDOW_DAYS` (default 30) of payment; cancel their own `REQUESTED` refund; list their own |
| Seller (`refunds:review`)    | List refunds on their stores' orders; approve or reject them (never one they asked for themselves)                                   |
| Admin (`refunds:manage`)     | Everything above on any order; issue a refund directly (no window, approved at once); retry `FAILED`; sync with the provider now     |

## Never refunding more than was paid

Each order carries `refundPendingPaise` (asked for or in progress) and `refundedPaise` (done). Creating or retrying a refund reserves the amount with one conditional update, inside the transaction that creates the refund:

```js
Order.updateOne(
  {
    _id,
    status: { $in: ["PAID", "PARTIALLY_REFUNDED"] },
    $expr: { $lte: [pending + refunded + amount, totals.totalPaise] },
  },
  { $inc: { refundPendingPaise: amount } },
);
```

MongoDB applies this atomically per document. With five concurrent requests for 40% each, exactly two succeed and three get `409`, which is tested. A rejected, cancelled or failed refund gives its reservation back. On success the amount moves from pending to refunded. `POST /refunds` also requires an `Idempotency-Key`, so a double click is replayed instead of reserving twice. Razorpay and Stripe enforce the same limit on their side as a second line of defence.

## Talking to the provider

- **Send:** `APPROVED → PROCESSING` is claimed first, so only one worker sends. The provider gets the amount, `receipt = our refund id` (Razorpay `receipt`, Stripe `metadata.receipt`), and an `Idempotency-Key` of `refund-<id>-<attempt>` (Stripe).
- **Answer received:**
  - `PROCESSED` → succeed
  - `PENDING` → stay `PROCESSING`; a webhook or the job finishes it
  - refused (4xx) → `FAILED`, the amount is freed, and an admin can retry
- **No answer** (timeout, 5xx): the refund stays `PROCESSING` with `lastError` set. It is never treated as failed, because the refund may have happened.
- **Checking again** (`syncRefund`, run by the job, a webhook or the admin sync endpoint):
  1. If we know the provider refund id, fetch it.
  2. Otherwise list the payment's refunds at the provider and look for **our receipt**. If it is there, adopt it: the reply was lost but the refund exists.
  3. If the provider answered and has no such refund, the send never arrived. It is sent again, but only once the last send is more than 2 minutes old (longer than any provider timeout, so a slow first send can't be doubled), and at most 5 times before it becomes `FAILED` with `NOT_SUBMITTED`.

## On success (one transaction)

- The refund becomes `SUCCEEDED` with its split (below).
- **Order:** `refundPendingPaise − amount`, `refundedPaise + amount`. Status becomes `PARTIALLY_REFUNDED`, or `REFUNDED` once everything is back.
- **Payment:** `refundedPaise + amount`. Status becomes `PARTIALLY_REFUNDED`, or `REFUNDED` when every order of the checkout is refunded.
- **Fully refunded order only:** download grants are revoked (`revokedAt`, and the download endpoint answers 409), and physical items are restocked (`onHand` and `available` go up by the quantity). Service bookings are left as they are, by decision.
- An outbox event `refund.succeeded` carries the amounts and the split; the ledger posts it ([ledger-design.md](ledger-design.md)).
- `RECOVERY` refunds only mark their payment attempt (`refundId`). The money was never counted as an order payment.

## Commission, GST and seller shares

`splitRefund` (`utils/refund-split.ts`) gives back the same share of the platform's commission, and of the GST the platform holds (Phase 8), as the share of the order being refunded. It uses cumulative rounding:

```text
share(part)        = floor(part × refundedAfter / total) − floor(part × refundedBefore / total)
commissionReversal = share(commission)
taxReversal        = share(tax)
sellerAdjustment   = amount − commissionReversal − taxReversal
```

However an order is refunded in parts, the reversals add up to exactly the order's commission and GST once it is fully refunded. This is tested with uneven parts, and BigInt keeps large amounts exact. The three values are stored on the refund and sent in the outbox event, and the ledger posts them as an `ORDER_REFUND` journal ([ledger-design.md](ledger-design.md)).

## Background job

Queue `refunds`, job `sync` every 2 minutes (`syncRefunds`):

1. Sends `APPROVED` refunds that were never sent, for example after a crash between approval and sending.
2. Checks `PROCESSING` refunds whose last check is over 2 minutes old.
3. Creates and sends `RECOVERY` refunds for captured attempts flagged `refundRequired`. The unique index on `attemptId` makes a second run a no-op.

## Events

Outbox events, all on aggregate `Refund`: `refund.requested`, `refund.approved`, `refund.rejected`, `refund.cancelled`, `refund.succeeded`, `refund.failed`.

Audit log entries: `refund.issued`, `refund.approved`, `refund.rejected`, `refund.cancelled`, `refund.retried`.

## Tests

`tests/integration/refunds.test.ts` covers:

- A partial refund approved by the seller, then the remainder: order, payment, stock, the split adding up, and a reconcile afterwards that doesn't flag it as late money.
- A digital order fully refunded with downloads revoked.
- An amount over the limit.
- Five concurrent partial refunds.
- An idempotent replay.
- Reject and cancel freeing the amount.
- Ownership and permissions.
- The refund window.
- Unpaid orders.
- Provider timeout → re-sent → succeeded.
- Lost reply → found by receipt, with no second refund.
- Provider refusal → `FAILED` → admin retry.
- A pending refund while the provider is down, then synced.
- An automatic recovery refund, created once.

`tests/unit/webhooks-refunds.test.ts` covers the split maths.
