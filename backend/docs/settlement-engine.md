# Settlement engine

How sellers get paid (Phase 9). Code: `services/settlement.service.ts`, `services/payout-simulator.ts`, `utils/settlement.ts` (pure rules), `controllers/settlement.controller.ts`, `routes/settlement.routes.ts`, `jobs/settlement.job.ts`, `models/{settlement,transfer,simulated-transfer}.model.ts`. Ledger side: [ledger-design.md](ledger-design.md). Checking payouts against the rail: [reconciliation.md](reconciliation.md).

## What a seller is owed

The ledger is the only source. A seller is owed the balance of their `SELLER_PAYABLE` account (sales credited at capture, less refunds). `sellerBalances` is a read model and is never used to decide a payout.

`splitEarnings` (pure, unit tested) splits that balance per currency:

| Part        | Meaning                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| `pending`   | Orders booked less than `REFUND_WINDOW_DAYS` ago. A customer can still ask for a refund.                    |
| `inTransit` | Already in a transfer that is `CALCULATED` or `INITIATED`. Still owed in the ledger, but not offered again. |
| `held`      | Payable, but an admin put the seller's payouts on hold.                                                     |
| `available` | Can go in the next batch.                                                                                   |
| `deficit`   | The seller owes us (a refund after a payout). Taken from later earnings, never paid out.                    |

`paidOutPaise` (processed less reversed payouts) is shown next to it, so a seller sees what actually reached their bank account.

## Batches

A batch (`settlements`) is made by the weekly job (`SETTLEMENT_SCHEDULE`, default Monday 06:00 `SETTLEMENT_TIMEZONE`) or by an admin (`POST /settlements`). `planBatch` (pure) decides, per seller and currency, either one transfer for the whole available amount, or a skip with a reason:

`SELLER_NOT_APPROVED`, `ON_HOLD`, `PAYOUT_IN_PROGRESS`, `RAIL_UNAVAILABLE`, `NO_PAYOUT_ACCOUNT`, `NOTHING_AVAILABLE`, `BELOW_MINIMUM` (`SETTLEMENT_MIN_PAYOUT_PAISE`, default ₹500; the money rolls over to the next batch).

The batch, its skips and its transfers are written in **one transaction**. The transfers are then sent one by one, outside the transaction.

## A transfer's life

```text
CALCULATED ──claim + send──▶ INITIATED ──rail: processed──▶ PROCESSED ──rail: settled to bank──▶ SETTLED
    │                           │                              │                                  │
    └─ admin cancels ─▶ FAILED   └─ rail: failed / refused ─▶ FAILED                                │
                                                               └────── rail: reversed ─▶ REVERSED ◀─┘
```

The master brief asks to keep four facts apart. They map to the statuses like this:

| Fact                           | Status       | Ledger journal     | Effect                                                           |
| ------------------------------ | ------------ | ------------------ | ---------------------------------------------------------------- |
| Internal settlement calculated | `CALCULATED` | none               | Nothing has left us                                              |
| Provider transfer initiated    | `INITIATED`  | `PAYOUT_INITIATED` | Our clearing balance → `SETTLEMENT_CLEARING`; seller still owed  |
| Provider transfer processed    | `PROCESSED`  | `PAYOUT_PROCESSED` | `SELLER_PAYABLE` goes down: the money is in the seller's account |
| Actual settlement confirmed    | `SETTLED`    | none               | The rail settled it to the seller's bank                         |
| Failed after being sent        | `FAILED`     | `PAYOUT_FAILED`    | Undoes `PAYOUT_INITIATED`; the seller is owed again              |
| Came back after processing     | `REVERSED`   | `PAYOUT_REVERSED`  | `SELLER_PAYABLE` goes up again                                   |

A seller is never shown as paid just because a batch or a transfer record exists: `SELLER_PAYABLE` only moves when the rail says `processed`.

Every move is a conditional update (`findOneAndUpdate({ _id, status: <allowed from> })`, from `TRANSFER_TRANSITIONS`) in the same transaction as its journal (`bookJournals`). Journal keys are `<KIND>:<transfer id>`, so each step is booked once, however many workers try.

## Rails

`SETTLEMENT_PROVIDER` picks the rail.

| Rail                  | What it is                                                                                                                                                                                                                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SIMULATOR` (default) | An internal stand-in for a bank-transfer rail with records of its own (`simulatedTransfers`). **It pays nobody.** A new transfer is `PENDING`, becomes `PROCESSED` on its first check, and is settled `SETTLEMENT_SIMULATOR_SETTLE_SECONDS` later. Used for development, demos and tests.          |
| `RAZORPAY_ROUTE`      | Razorpay Route direct transfers (`POST /v1/transfers`) from our Razorpay balance to the seller's linked account (`acc_...`, set by an admin in `PUT /settlements/sellers/:id/payout-account`). INR only. Other currencies are skipped with `RAIL_UNAVAILABLE` rather than "paid" by the simulator. |

**Route needs approval from Razorpay.** Route must be enabled on the account, direct transfers must be activated (ask Razorpay support), and each seller needs a linked account that has passed KYC. None of this can be tested without that access, so the automated tests use a fake Route (`tests/helpers/payment-provider.ts`) and the simulator. Razorpay has no idempotency key on `POST /transfers`, so our transfer id is sent in `notes.receipt` and a lost reply is found again with `GET /transfers?from&to` before anything is re-sent.

## When the rail misbehaves

| Situation                             | What happens                                                                                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crash after the batch was written     | Transfers stay `CALCULATED`; the verify job (every 2 minutes) claims and sends them                                                                                                            |
| Rail not configured                   | Transfers stay `CALCULATED` until it is, or until an admin cancels them (`FAILED`, no journal, money still owed)                                                                               |
| No answer (timeout, 5xx)              | Stays `INITIATED` with `lastError: NO_ANSWER`. Never assumed failed                                                                                                                            |
| Reply lost (the transfer was made)    | The next check lists the rail's transfers and finds ours by receipt. Nothing is sent again                                                                                                     |
| The rail clearly never got it         | After `RECHECK_AFTER_MS` (2 minutes) with nothing found, it is sent again (one worker only, conditional on `lastSubmittedAt`). After `MAX_AUTO_SUBMITS` (5) tries → `FAILED` / `NOT_SUBMITTED` |
| Refused (account not active...)       | `FAILED` with the provider's code, `PAYOUT_FAILED` booked                                                                                                                                      |
| Reversed after processing or settling | `REVERSED`, `PAYOUT_REVERSED` booked. The job doesn't re-check `SETTLED` transfers, but an admin sync and the reconciliation reprocess do                                                      |

## Doing it once

- **Scheduled batch:** key `SCHEDULED:<local date>` with a unique index. The job firing twice, or on two servers, makes one batch.
- **Manual batch:** `Idempotency-Key` required. The same key replays the first answer.
- **Concurrent batches:** `transfers.openKey` (`<sellerId>:<currency>` while not finished) has a unique index. Two batches can never both pay one seller. The loser gets `409` or skips the seller with `PAYOUT_IN_PROGRESS`.
- **Sending:** `CALCULATED → INITIATED` is claimed first, with its journal, so only the worker that won the claim calls the rail.

## Admin operations

`GET /settlements/preview` (what a batch now would do), `POST /settlements`, batch and transfer lists, `POST /settlements/transfers/:id/sync`, `POST /settlements/transfers/:id/cancel` (only `CALCULATED`), per-seller view, payout account, hold and release. Every change is audited (`settlement.*` actions). Sellers see their own transfers in `GET /settlements/mine` and the payout breakdown in `GET /earnings`. Endpoints: [api-specification.md](api-specification.md#settlements-phase-9).

## Configuration

| Variable                              | Default        | Meaning                                                     |
| ------------------------------------- | -------------- | ----------------------------------------------------------- |
| `SETTLEMENT_PROVIDER`                 | `SIMULATOR`    | `SIMULATOR` or `RAZORPAY_ROUTE` (needs the Razorpay keys)   |
| `SETTLEMENT_MIN_PAYOUT_PAISE`         | `50000`        | Smaller amounts roll over                                   |
| `SETTLEMENT_SCHEDULE`                 | `0 6 * * 1`    | Cron for the batch job                                      |
| `SETTLEMENT_TIMEZONE`                 | `Asia/Kolkata` | Time zone of both cron schedules and of the batch's day key |
| `SETTLEMENT_SIMULATOR_SETTLE_SECONDS` | `60`           | Simulator: processed → settled delay                        |
| `REFUND_WINDOW_DAYS`                  | `30`           | Also how long earnings stay pending                         |

## Tests

`tests/unit/settlements.test.ts`: earnings split, batch plan reasons, transfer transitions, batch status, payout journals (balanced, net to zero on fail and reverse), and the Route adapter request and response mapping.

`tests/integration/settlements.test.ts`:

- pending → available → paid, with every journal and the integrity check
- duplicate execution: the scheduled job three times at once; concurrent manual batches; same-key replay
- lost reply found by receipt; timeout, re-send, then give up
- refused and failed payouts owed again
- reversal before and after settling
- hold and release
- permissions
- Route: linked account required, sent with our receipt, settled
- unconfigured rail and cancel

## Known limits

- One transfer per seller and currency per batch, for the whole available amount. No partial or scheduled-per-seller payouts.
- Route `partially_reversed` is not mapped. It reads as pending and reconciliation reports it as a status mismatch for a person to handle.
- A deficit is not chased: it is taken from later earnings only.
- Gateway settlement into our bank (Razorpay settling to us) is checked by reconciliation, not booked as its own journal.
