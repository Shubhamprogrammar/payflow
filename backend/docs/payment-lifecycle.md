# Payment lifecycle

This doc follows one payment from start to finish. Code: `services/payment.service.ts`, `utils/payment-state.ts`, `models/payment.model.ts`, `models/payment-attempt.model.ts`. Endpoint shapes are in [api-specification.md](api-specification.md). Provider choice and switching are in [payment-orchestration.md](payment-orchestration.md). Refunds are in [refund-engine.md](refund-engine.md).

## Records

- **Payment:** one per checkout (unique index). The amount is copied from the checkout's immutable totals and can never change.
- **PaymentAttempt:** one per try at the provider (a declined card, then a UPI payment). It holds the provider's view, refreshed on every verify or reconcile.
- **Provider order:** made once per payment and provider (Razorpay `order_…`, Stripe `pi_…`). Every one is kept in `payment.providerOrders`.

## States

```text
CREATED ─▶ PENDING ─▶ AUTHORIZED ─▶ CAPTURED ─▶ PARTIALLY_REFUNDED ─▶ REFUNDED
   │          │  ▲          │            └──────────────────────────────▲
   │          ▼  │          ▼
   │        FAILED ◀────────┘ (capture refused)
   └──────▶ CANCELLED (checkout closed before anything was paid)
```

The allowed moves are listed in `PAYMENT_TRANSITIONS`. Every change is a conditional update whose filter lists the statuses allowed to move (`statusesThatCanBecome`), so the check and the write are one atomic step.

## The happy path

1. `POST /payments` creates the Payment and claims it (`orderClaimedAt`), so two requests can't create two provider orders. It then creates the provider order with **manual capture** and saves its id.
2. The customer pays in the provider's window. The money is authorised, not taken yet.
3. `POST /payments/mine/:id/verify`:
   - Checks Razorpay's signature if there is one. Stripe has none.
   - Then **asks the provider** what happened. The browser is never trusted for the outcome.
4. **Capture** (`captureAndFulfil`):
   - Lock the checkout to this try (`capturingProviderPaymentId`) in a transaction. While it's locked, the checkout can't expire, be cancelled or switch provider.
   - Capture at the provider, outside any transaction.
   - **Fulfil** in one transaction:
     - payment `CAPTURED`; checkout and orders `PAID`
     - stock confirmed, bookings confirmed, download grants created
     - bought lines removed from the cart
     - a `payment.captured` outbox event (with the provider's fee when known); the ledger books it within seconds ([ledger-design.md](ledger-design.md))

## When things go wrong

| Situation                                     | What happens                                                                                                                                  |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider timeout / 5xx on any call            | `UNCERTAIN`: never treated as failed. Nothing is undone; reconcile finds out later                                                            |
| Capture answer lost                           | The lock stays. The stuck-payment job (every 2 min), a reconcile, a webhook or checkout expiry finishes it                                    |
| Browser never comes back                      | A webhook, the customer's reconcile button, or the expiry worker (which reconciles before releasing stock)                                    |
| Paid after the checkout closed                | Not captured, so the bank releases the authorisation. If the provider captured it anyway: `refundRequired`, then an automatic RECOVERY refund |
| Different amount authorised                   | Never captured (`AMOUNT_MISMATCH`)                                                                                                            |
| Our server crashes between capture and fulfil | Reconcile sees `CAPTURED` at the provider and fulfils. Fulfil is conditional, so it runs only once                                            |

Reconcile (`reconcilePayment`) fetches every try on every provider order of the payment, settles them successes first, and is safe to run any number of times.
