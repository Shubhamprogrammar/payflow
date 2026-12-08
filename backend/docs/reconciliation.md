# Reconciliation

Comparing our records with what the providers and the payout rail hold (Phase 9). Code: `services/reconciliation.service.ts` (gathering and fixing), `utils/reconciliation.ts` (pure comparison, unit tested), `controllers/reconciliation.controller.ts`, `routes/reconciliation.routes.ts`, `models/reconciliation-{run,item}.model.ts`. Scheduled by `jobs/settlement.job.ts`.

## What is compared

A run covers one window (`from` inclusive, `to` exclusive, at most 31 days).

| Kind         | Ours                                                                                              | Theirs                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `PAYMENT`    | Payments captured in the window, and late payments we owe back (`paymentAttempts.refundRequired`) | Every try on each of our provider orders (`fetchOrderPayments`), plus the provider's settlement report |
| `REFUND`     | Refunds created in the window (`PROCESSING`, `SUCCEEDED`, `FAILED`)                               | The provider's refunds for each payment (`fetchPaymentRefunds`), plus the settlement report            |
| `TRANSFER`   | Payouts created in the window, per rail                                                           | The rail's transfers (`listTransfers`; simulator records or Razorpay Route)                            |
| `SETTLEMENT` | —                                                                                                 | Settlement report lines the gateway has not settled to us after 5 days                                 |

The settlement report comes from `fetchSettlementItems`: Razorpay's `/settlements/recon/combined` (per day), or Stripe balance transactions. It also carries the provider's fee.

Every status on both sides is reduced to `DONE`, `PENDING` or `FAILED` before comparing. For example, Razorpay `captured` and `refunded` are both `DONE`: the payment money did move.

## What is reported

| Issue                | Meaning                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| `MISSING_INTERNAL`   | The provider has a payment we have no record of                                                  |
| `MISSING_PROVIDER`   | We think money moved, the provider has no such record                                            |
| `DUPLICATE`          | Two of our records point to one provider record, or a second finished try on one of our payments |
| `AMOUNT_MISMATCH`    | Amount or currency differ                                                                        |
| `STATUS_MISMATCH`    | Done on one side, failed or pending on the other                                                 |
| `DELAYED`            | Not final after 24 hours (5 days for gateway settlement)                                         |
| `UNMATCHED_REFUND`   | A refund at the provider that matches none of ours                                               |
| `UNMATCHED_TRANSFER` | A transfer on the rail that matches none of ours                                                 |
| `FEE_MISMATCH`       | The provider's fee differs from the `GATEWAY_FEE` journal, or we have none                       |
| `MISSING_JOURNAL`    | The money moved but the ledger has no journal for it                                             |

Provider records just outside the window that we do know about are not reported as missing.

## Investigating

Each finding is a `reconciliationItems` row (`OPEN`), filterable by run, status, kind, issue and provider.

`POST /reconciliation/items/:id/reprocess` runs the normal, idempotent fix and stores what happened. It never invents money:

| Item                          | Reprocess                                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `MISSING_JOURNAL`             | Publishes the waiting outbox events                                                                         |
| `FEE_MISMATCH`, no fee booked | Books the provider's fee under the same key a capture-time fee would use (`GATEWAY_FEE:<payment id>`), once |
| `FEE_MISMATCH`, different fee | `409`: correct it with a ledger adjustment                                                                  |
| Payment                       | `reconcilePayment` (the same code as webhooks and the expiry job)                                           |
| Refund                        | `syncRefundNow`                                                                                             |
| Transfer                      | `syncTransfer`, which also re-checks `SETTLED` transfers for a reversal                                     |
| Anything without our record   | `409`: needs a person                                                                                       |

`POST /reconciliation/items/:id/resolve` closes an item as `RESOLVED` or `IGNORED` with a required note. Both actions are audited.

## Runs

- **Daily job:** `RECONCILIATION_SCHEDULE` (default 02:30 `SETTLEMENT_TIMEZONE`) checks the last 25 hours. The extra hour overlaps the previous run so nothing falls between runs.
- **Manual:** `POST /reconciliation/runs { from, to }`.
- **One at a time:** a unique partial index on `status: RUNNING`, so a second run gets `409`. A `RUNNING` run older than an hour (its process died) is marked `FAILED` before the next starts.
- **Provider down:** the run still finishes `COMPLETED`, with what it could not check in `errors`. It is partial, and the next run covers the window again.
- Runs are read-only towards providers. Only reprocess changes anything, through the normal code.

## Tests

- `tests/unit/settlements.test.ts`: every issue type in `compareRecords`.
- `tests/integration/reconciliation.test.ts`:
  - a clean run
  - a missing journal, fixed by reprocess
  - a fee known only from the report: booked once, a second click is harmless, a different fee needs a person
  - unknown money: resolve and audit
  - a late gateway settlement
  - transfer amount mismatch, unknown transfer, reversal after settling (fixed by reprocess)
  - provider down
  - one run at a time and stale-run recovery
  - the scheduled window
  - validation and permissions

## Known limits

- Razorpay's report is fetched per UTC day, so a window that is not whole days reads a little extra (filtered by the comparison).
- A provider record outside our window that we never knew is reported in the window its report line falls in.
- No automatic fixes for amount mismatches or unknown money. Those always need a person.
