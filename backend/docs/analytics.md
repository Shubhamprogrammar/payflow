# Analytics

Sales, refunds, commissions, bookings and payment success over a time window. Code: `services/analytics.service.ts` (aggregations), `utils/analytics.ts` (buckets and rates, unit tested), `controllers/analytics.controller.ts`, `routes/analytics.routes.ts`.

## Reports

| Endpoint                  | Who                                      | What                                                                                                                             |
| ------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /analytics/seller`   | Sellers (`analytics:read-own`), own data | Summary, series, top products, bookings                                                                                          |
| `GET /analytics/platform` | Admins (`analytics:read-all`)            | The same for the whole marketplace, plus payment success by provider and method, top sellers, new customers and sellers, payouts |

Query: `from`, `to` (ISO dates; default the last 30 days, at most 366), `interval` (`day` | `week` | `month`, default `day`), `currency` (default `INR`). One currency per report: amounts in different currencies are never added together.

## Where the numbers come from

| Number                             | Source                                                                                                                            |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Orders, gross sales, average order | Orders **paid** in the window (`paidAt`), from their immutable totals                                                             |
| Refunds, refunded                  | `ORDER` refunds that **succeeded** in the window (`succeededAt`)                                                                  |
| Net sales                          | Gross − refunded                                                                                                                  |
| Commission (platform take)         | Order commission − commission given back by those refunds                                                                         |
| Seller earnings                    | Order seller net − seller adjustments of those refunds                                                                            |
| Refund rate                        | Refunded ÷ gross, in basis points                                                                                                 |
| Top products                       | Order lines of paid orders, by what the buyer paid for the line                                                                   |
| Bookings                           | Bookings whose slot starts in the window, by status; cancellation and no-show rates                                               |
| Payment success                    | Payment tries created in the window: captured (`CAPTURED` / `REFUNDED`) ÷ (captured + failed). Tries still open count neither way |
| Payouts                            | Transfers processed in the window                                                                                                 |

A refund counts in the period it **succeeded**, not the period of the order. A period's net sales can therefore be negative, which is what happened to cash in that period.

Periods are calendar days, weeks (starting Monday) or months in `SETTLEMENT_TIMEZONE` (default `Asia/Kolkata`). MongoDB buckets with `$dateTrunc` + `$dateToString`, and `bucketKeys()` lists the same keys so periods with no sales appear as zeros (a chart has no gaps).

These are **reports**, read from the order snapshots and refunds. Balances and money owed always come from the [ledger](ledger-design.md). The two agree because the ledger books exactly these orders and refunds.

## Response

```json
{
  "window": {
    "from": "...",
    "to": "...",
    "interval": "day",
    "currency": "INR",
    "timezone": "Asia/Kolkata"
  },
  "summary": {
    "orders": 2,
    "grossSalesPaise": 40000,
    "refunds": 1,
    "refundedPaise": 20000,
    "netSalesPaise": 20000,
    "commissionPaise": 2000,
    "taxPaise": 0,
    "sellerEarningsPaise": 18000,
    "averageOrderPaise": 20000,
    "refundRateBps": 5000
  },
  "series": [
    {
      "period": "2026-12-08",
      "orders": 2,
      "grossSalesPaise": 40000,
      "refundedPaise": 20000,
      "commissionPaise": 2000,
      "netSalesPaise": 20000
    }
  ],
  "topProducts": [
    { "productId": "...", "title": "...", "type": "PHYSICAL", "quantity": 2, "revenuePaise": 40000 }
  ],
  "bookings": {
    "upcoming": 1,
    "completed": 0,
    "cancelled": 1,
    "noShow": 0,
    "cancellationRateBps": 5000,
    "noShowRateBps": 0
  }
}
```

The platform report adds:

- `payments`: `attempts`, `captured`, `failed`, `successRateBps`, `byProvider[]`, `byMethod[]`
- `topSellers[]`
- `growth`: `newCustomers`, `newSellers`
- `payouts`: `processed`, `processedPaise`

## Performance

Each report is a handful of aggregations on indexed fields, run in parallel:

- orders: `paidAt`, plus `sellerId` for a seller's report
- refunds: `sellerId`, `status`
- payment attempts and transfers: by time

They run on every request. If the platform grows, cache them for a few minutes or keep daily totals.

## Tests

- **Unit:** bucket keys (day / week / month, time zones, no gaps), rates, averages.
- **Integration** (`tests/integration/analytics.test.ts`), with numbers worked out by hand:
  - a seller's summary, refund effects, top products and gap-free series
  - seller isolation
  - platform GMV and take, payment success 3/4 with a declined card, top sellers, weekly buckets on Mondays
  - booking counts
  - validation and permissions
