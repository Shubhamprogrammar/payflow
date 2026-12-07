# Ledger design

How PayFlow records money (Phase 8). The ledger is the **source of truth** for who owes what: the platform, each seller, the government (GST) and customers waiting for a refund. Everything else (seller balances, reports) is derived from it.

Code:

- `utils/ledger.ts`: the pure rules and the journals the system posts (unit tested)
- `utils/refund-split.ts`: how a refund is shared
- `services/ledger.service.ts`: posting, the outbox publisher, reports, manual journals, seller earnings
- `jobs/ledger.job.ts`: runs the publisher every 5 seconds
- models: `ledger-account`, `ledger-journal`, `ledger-entry`, `seller-balance`, `append-only`

Endpoint shapes are in [api-specification.md](api-specification.md#ledger).

## Double entry in one paragraph

Every money event is a **journal**: two or more **entries** (lines), each a debit or a credit to one **account**, where debits equal credits. Assets and expenses grow with debits; liabilities and revenue grow with credits. Because every journal balances, the whole ledger balances, and a trial balance that doesn't is proof of a bug.

## Chart of accounts

One account per code and currency. `SELLER_PAYABLE` has one per seller too.

| Code                   | Type      | Meaning                                                         |
| ---------------------- | --------- | --------------------------------------------------------------- |
| `PAYMENT_CLEARING`     | ASSET     | Captured money the provider holds for us, not yet settled       |
| `GATEWAY_CLEARING`     | ASSET     | Settled by the gateway, on the way to our bank (Phase 9)        |
| `SETTLEMENT_CLEARING`  | ASSET     | Paid out to a seller, waiting for the bank to confirm (Phase 9) |
| `SELLER_PAYABLE`       | LIABILITY | What we owe each seller                                         |
| `REFUND_LIABILITY`     | LIABILITY | Captured money we could not honour and must give back           |
| `TAX_LIABILITY`        | LIABILITY | GST collected (prices include it), owed to the government       |
| `COMMISSION_REVENUE`   | REVENUE   | The platform's commission                                       |
| `GATEWAY_FEES`         | EXPENSE   | What Razorpay / Stripe kept                                     |
| `PLATFORM_ADJUSTMENTS` | EXPENSE   | Goodwill credits and corrections posted by a super admin        |

Accounts are created on first use. They hold **no stored balance**: a balance is always the sum of the account's entries. That keeps one hot document (`PAYMENT_CLEARING`) from being written by every posting, and leaves nothing that can drift.

## What gets posted

Decisions made for this phase: the platform **holds GST** and **bears the gateway fee**. So the seller is owed `total − GST − commission` (`order.totals.sellerNetPaise`).

Example: an order of ₹1,180.00 with ₹180.00 GST inside and 10% commission on the ₹1,000.00 taxable value. Razorpay keeps ₹23.60.

| Journal (`kind`)  | When                                                                               | Debit                                                                      | Credit                                                                       |
| ----------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `CAPTURE`         | `payment.captured`: one journal, lines per order                                   | `PAYMENT_CLEARING` 1,180.00                                                | `SELLER_PAYABLE` 900.00, `COMMISSION_REVENUE` 100.00, `TAX_LIABILITY` 180.00 |
| `GATEWAY_FEE`     | same event, if the provider reported a fee                                         | `GATEWAY_FEES` 23.60                                                       | `PAYMENT_CLEARING` 23.60                                                     |
| `ORDER_REFUND`    | `refund.succeeded` (ORDER), e.g. half refunded                                     | `SELLER_PAYABLE` 450.00, `COMMISSION_REVENUE` 50.00, `TAX_LIABILITY` 90.00 | `PAYMENT_CLEARING` 590.00                                                    |
| `LATE_PAYMENT`    | `payment.refund_required` (money captured on a closed checkout or abandoned order) | `PAYMENT_CLEARING`                                                         | `REFUND_LIABILITY`                                                           |
| `RECOVERY_REFUND` | `refund.succeeded` (RECOVERY)                                                      | `REFUND_LIABILITY`                                                         | `PAYMENT_CLEARING`                                                           |
| `ADJUSTMENT`      | a super admin, by hand                                                             | any balanced lines                                                         |                                                                              |
| `REVERSAL`        | a super admin reverses a journal                                                   | the original's credits                                                     | the original's debits                                                        |

Every capture and refund line also carries the `sellerId` and `orderId` it is about (also on commission and tax lines), so seller earnings and the commission report are plain sums.

Gateway fees: Razorpay returns `fee` on a captured payment (GST on the fee included). Stripe gives it on the expanded `balance_transaction`, which we ask for; a fee in a different settlement currency is left out here and is for Phase 9 reconciliation. A fee the provider didn't report at capture time is not posted yet (see known issues).

Refunds are never refunded fees: Razorpay and Stripe keep their fee, so after a full refund `PAYMENT_CLEARING` is short by exactly the fee, which is correct.

### The refund split

`splitRefund(order, refundedBefore, amount)` gives back the same share of the commission and of the GST as the share of the order being refunded, with **cumulative rounding**:

```text
share(part) = floor(part × refundedAfter / total) − floor(part × refundedBefore / total)
commissionReversal = share(commission)
taxReversal        = share(tax)
sellerAdjustment   = amount − commissionReversal − taxReversal
```

However an order is refunded in parts, the reversals add up to exactly the order's commission and GST, and the seller's parts to exactly their net. When the seller's net is 0 (100% commission plus GST), one part can come out at −1 paise for the seller; the ledger posts it as a 1 paisa credit and the totals still match. All three numbers are saved on the refund (`commissionReversalPaise`, `taxReversalPaise`, `sellerAdjustmentPaise`).

## Rules and how they are enforced

| Rule                        | How                                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Every journal balances      | `checkJournal` before every posting: ≥ 2 lines, positive whole paise, both sides present, debits = credits (BigInt sum), ≤ 50 lines    |
| One currency per journal    | the currency is on the journal; every line goes to an account of that currency                                                         |
| Seller lines name a seller  | `checkJournal` refuses a `SELLER_PAYABLE` line without `sellerId`                                                                      |
| Posted entries never change | `appendOnly` model middleware refuses every update, delete, replace, bulk write and re-save of journals, entries and accounts          |
| Corrections are reversals   | `POST /ledger/journals/:id/reverse` posts the mirror image; the original stays. Unique index on `reversalOf`: reversed at most once    |
| No duplicate journals       | unique `key` = `<KIND>:<source id>`, checked inside the transaction, and the index catches a race                                      |
| Every journal has a source  | `sourceType` + `sourceId` are required: `Payment`, `Refund`, `ProviderPayment`, `LedgerJournal` (reversal) or `Manual`, plus `eventId` |
| Posting is transaction-safe | journal, entries, seller balance moves and the outbox `PUBLISHED` mark commit together, or not at all                                  |
| Who posted and why          | `postedBy` (null = system) and `reason` on the journal; manual postings also write an audit log entry in the same transaction          |

Journal keys:

| Kind              | Key                                |
| ----------------- | ---------------------------------- |
| `CAPTURE`         | `CAPTURE:<paymentId>`              |
| `GATEWAY_FEE`     | `GATEWAY_FEE:<providerPaymentId>`  |
| `ORDER_REFUND`    | `ORDER_REFUND:<refundId>`          |
| `LATE_PAYMENT`    | `LATE_PAYMENT:<providerPaymentId>` |
| `RECOVERY_REFUND` | `RECOVERY_REFUND:<refundId>`       |
| `ADJUSTMENT`      | `ADJUSTMENT:<new id>`              |
| `REVERSAL`        | `REVERSAL:<original journal id>`   |

The late-payment key uses the provider payment id, not the event id, because the same late payment can be flagged more than once.

## From outbox to journal

```text
payment / refund transaction ──writes──▶ outboxEvents (PENDING)
                                             │
ledger job (every 5 s) ── publishOutbox ─────┘ oldest first, 100 at a time
   for each event:
     1. draftsFor(event): reads the source records (their money fields are immutable)
        and builds the lines. Events with no money effect give no journal.
     2. ensureAccounts: opens missing accounts and seller balances (outside the transaction)
     3. one transaction: postJournal for each draft + mark the event PUBLISHED
     4. failure: attempts + 1, lastError saved, the event stays PENDING and is retried next run;
        the other events go on
```

- **Exactly once in the books:** the journal key makes a second delivery, a second worker or a crash-and-retry a no-op. Three publishers on the same events post each journal once (tested).
- **Amounts are read from the source**, not trusted from the event: the capture journal is built from the orders' immutable totals and must add up to the captured amount, or the event fails with a clear error.
- **Order:** events are taken oldest first. If one fails, later ones still post; the books are temporarily incomplete, never wrong, and `GET /ledger/integrity` shows the failing event.

## Seller balances (a projection)

`sellerBalances` holds each seller's `SELLER_PAYABLE` balance, credits, debits and entry count. It moves with `$inc` in the same transaction as every posting, so it is always in step with the entries, but it is **not** the truth:

- `GET /ledger/seller-balances/verify` compares it with a sum of the entries.
- `POST /ledger/seller-balances/rebuild` (super admin, audited) recomputes it from the entries in one snapshot transaction. A posting that lands meanwhile conflicts with it, and one of the two is retried.

## Integrity check

`GET /ledger/integrity` returns `ok: true` only when:

- every journal's entries balance, add up to its `totalPaise`, and number `lineCount`
- no entry points to a missing journal
- debits equal credits in every currency
- every seller balance matches the entries
- no outbox event is failing

It also reports the pending outbox count and the oldest pending event.

## Reports

| Endpoint                    | What                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `GET /ledger/accounts`      | accounts with debits, credits and balance on their normal side                     |
| `GET /ledger/journals`      | journals with their lines; filter by kind, source, seller, order, date             |
| `GET /ledger/entries`       | entries; filter by account, kind, seller, order, date                              |
| `GET /ledger/trial-balance` | every account code in one currency, optionally as of a date                        |
| `GET /ledger/commissions`   | commission per seller: charged, reversed by refunds, net                           |
| `GET /earnings`             | the seller's own: gross sales, refunds, commission, GST held, adjustments, balance |
| `GET /earnings/entries`     | the seller's own `SELLER_PAYABLE` lines                                            |

## Access

| Who         | Permission          | Can                                                                            |
| ----------- | ------------------- | ------------------------------------------------------------------------------ |
| Admin       | `ledger:read`       | every report and the integrity check                                           |
| Super admin | `ledger:adjust`     | post adjustments, reverse journals, rebuild seller balances                    |
| Seller      | `earnings:read-own` | `/earnings` for their own seller account only; the filter is fixed server-side |

Adjustments and reversals need an `Idempotency-Key` and a reason of 5–500 characters.

## Tests

`tests/unit/ledger.test.ts`:

- an unbalanced journal is refused; so are one-sided journals, zero, negative and fractional amounts, too many lines, totals past the limit, seller lines without a seller and unknown accounts
- reversal cancels a journal
- normal-side balances
- capture lines for one and several stores
- a capture fully reversed by refunds in uneven parts nets every account to zero, also when the seller's part rounds to −1
- fee and late-money journals
- permissions

`tests/unit/webhooks-refunds.test.ts`: the split adds up to the commission and GST for uneven parts and for very large amounts.

`tests/integration/ledger.test.ts`:

- a capture is booked from its outbox event, once; delivering it again posts nothing
- three concurrent publishers post each source once
- a refund in two parts nets the order to zero on every account
- late money held as a refund liability and cleared by the recovery refund
- journals and entries cannot be updated, deleted or re-saved
- adjustments: admin refused, missing key, unbalanced and seller-less lines refused, replay, audit
- reversal once only, a reversal not reversible, two concurrent reversals → one 201, one 409
- a seller sees only their own earnings; sellers and customers can't read the ledger
- commission report and account balances
- a drifted seller balance is found and rebuilt
- an event that can't be posted waits with its reason and doesn't block others

## Known limits

- A gateway fee not reported at capture (Stripe settling in another currency, or a provider that reports it later) isn't posted yet; Phase 9 settlement reconciliation reads it from the settlement report and posts it with the same key.
- GST on the gateway fee (input tax credit) is booked as part of the fee expense, not as a separate tax asset.
- Payouts (`SELLER_PAYABLE` → `SETTLEMENT_CLEARING`) and gateway settlements (`PAYMENT_CLEARING` → `GATEWAY_CLEARING`) come in Phase 9.
- Reports aggregate entries on each request. Fine at this size; at scale, period snapshots (closing balances) can be added without changing the entries.
