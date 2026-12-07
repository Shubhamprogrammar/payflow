# Payment orchestration

How PayFlow picks a provider, tracks provider health, and moves a payment to another provider without risking a double charge (Phase 6). Code: `services/providers/`, `services/payment-provider.service.ts`, `utils/payment-routing.ts`, `switchPaymentProvider` in `services/payment.service.ts`. Endpoint shapes are in [api-specification.md](api-specification.md) (Gateway routing and `/payment-providers`).

## One interface

`PaymentProvider` (`services/providers/payment-provider.ts`) is the only interface in the codebase. The Razorpay and Stripe adapters turn their provider's REST API into common types, and keep their own URLs, signatures, webhook formats and errors inside the adapter. Each adapter declares its **capabilities**:

| Provider | Currencies | Methods                       | Can close an order | Browser needs |
| -------- | ---------- | ----------------------------- | ------------------ | ------------- |
| RAZORPAY | INR        | CARD, UPI, NETBANKING, WALLET | no                 | order id      |
| STRIPE   | USD, INR   | CARD                          | yes                | client secret |

Errors come in two kinds:

- `REJECTED`: the provider answered "no", so it's safe to treat as not happened.
- `UNCERTAIN`: timeout, network error, 5xx, 429, Stripe 409, or an unknown status. It may have worked.

## Routing

`routePayment` is a pure function. It starts from the admin settings (`paymentProviderConfigs`) narrowed to the provider's capabilities. A provider is skipped, in this order, if it is:

- not configured
- disabled
- excluded
- unable to take the currency
- outside its country list
- missing the method
- unhealthy

The first remaining provider by `priority`, then by name, wins. Routing only applies to a payment that has **no provider order yet**.

## Health (circuit breaker)

Every adapter call is wrapped (`withHealthTracking`). `UNCERTAIN` errors increase `consecutiveFailures` in MongoDB, so every API instance shares the count. Once `PROVIDER_FAILURE_THRESHOLD` failures happen in a row, the provider is `DOWN` for `PROVIDER_COOLDOWN_SECONDS`: no new orders go to it. Existing orders are still read, captured and refunded there. Any successful call, or an admin reset, restores it. A clear refusal does not count against a provider.

## Fallback without double charges

A timeout at provider A doesn't mean the customer wasn't charged there, so PayFlow never just "tries B":

1. **No order yet:** nothing can have been paid, so the next `POST /payments` simply routes again.
2. **Order exists:** the payment moves only through `POST /payments/mine/:id/switch-provider`, which:
   1. asks A for every try on the order. If A doesn't answer, it returns `409` and nothing changes.
   2. settles those tries. If one succeeded, it captures that instead of switching. If a try is still in flight, it refuses.
   3. cancels the order at A where possible (Stripe). Razorpay can't cancel orders.
   4. routes again without A and creates the order at B.
   5. swaps in one transaction, only if the payment still points at A's order. A's order becomes `ABANDONED`, and a `payment.provider_switched` outbox event is written.
3. Money that still arrives on an abandoned order is never captured. If the provider captured it by itself, it is flagged and refunded automatically ([refund-engine.md](refund-engine.md)).

Tests: `tests/unit/payment-orchestration.test.ts` and `tests/integration/payment-orchestration.test.ts`.
