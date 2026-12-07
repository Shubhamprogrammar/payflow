# Webhook flow

How PayFlow receives, stores and processes payment-provider webhooks (Phase 7). Code: `routes/webhook.routes.ts`, `services/webhook.service.ts`, `jobs/webhook.job.ts`, the `parseWebhook` function of each adapter in `services/providers/`.

## Why webhooks

The customer's browser tells us a payment happened (`verify`), but browsers close, networks drop and servers restart. The provider's webhook is a second, independent signal. PayFlow never needs it to be correct (reconcile and the background jobs also ask the provider), but it makes the system converge in seconds instead of minutes.

## Endpoints

| Provider | URL to set in the dashboard              | Secret env var            | Signature                                                                            |
| -------- | ---------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------ |
| Razorpay | `https://<api>/api/v1/webhooks/razorpay` | `RAZORPAY_WEBHOOK_SECRET` | `X-Razorpay-Signature` = HMAC-SHA256(raw body, secret), hex                          |
| Stripe   | `https://<api>/api/v1/webhooks/stripe`   | `STRIPE_WEBHOOK_SECRET`   | `Stripe-Signature: t=…,v1=…` = HMAC-SHA256(`t.` + raw body, secret); 5 min tolerance |

Subscribe at least to: Razorpay `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, `refund.failed`; Stripe `charge.succeeded`, `charge.captured`, `charge.failed`, `charge.refunded`, `refund.created`, `refund.updated`, `refund.failed`, `payment_intent.payment_failed`, `payment_intent.canceled`. Other events are stored and marked `IGNORED`.

## 1. Receive (HTTP, synchronous)

```text
provider ──POST raw bytes──▶ /webhooks/:provider   (mounted before express.json and the rate limit)
   │ 1. adapter.parseWebhook: verify the signature on the exact bytes (constant-time)
   │       no secret → 503   bad/old signature → 400   (nothing stored, provider retries)
   │ 2. insert into webhookEvents   unique { provider, eventId }
   │       duplicate key → $inc duplicates, keep the first one
   │ 3. if still RECEIVED: queue a BullMQ job (failure only logged; the sweep re-queues)
   └──── 200 { received: true, duplicate } ◀── only after the insert
```

- **Raw body:** the signature covers the bytes as sent. Parsing JSON and serialising it again would change whitespace and key order, so the router uses `express.raw`.
- **Persist before acknowledging:** the 200 is sent only after MongoDB confirmed the insert. If the insert fails, the provider gets a 5xx and sends the event again.
- **No PII stored:** the event row keeps only the ids (order, payment, refund, receipt), the type, the time and a SHA-256 of the body. The provider's payload, which holds the customer's email, phone and card details, is never saved.
- **Before the rate limiter:** providers send bursts from a few IPs and drop events we refuse. A forged request costs one HMAC and never reaches the database.

## 2. Process (worker, asynchronous)

Queue `webhooks`: one `process` job per event, with job id `webhook-<eventId>-<replays>`. A failing job is retried 8 times with exponential backoff (10 s, 20 s, 40 s and so on, about 42 minutes in total).

| Event object | What the worker does                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PAYMENT`    | Finds our Payment by provider order id (current or abandoned) or by provider payment id, then runs `reconcilePayment`: it fetches every try from the provider and settles it (capture, fail, refund-required) |
| `REFUND`     | Finds our Refund by provider refund id, by our receipt (= our refund id), or by provider payment id among `PROCESSING` refunds, then runs `syncRefund`, which fetches the refund from the provider            |
| `OTHER`      | Nothing: `IGNORED`                                                                                                                                                                                            |

Result statuses:

- `PROCESSED`: work done. The `result` field says what happened, for example `Payment CAPTURED`.
- `IGNORED`: not ours or not used. `result` gives the reason.
- `DEAD`: the last retry failed.

`attempts` and `lastError` record each try.

### Duplicates and out-of-order events

The worker **never applies the event's content**: the event only says what to look at. It always reads the current state from the provider and applies it with the same idempotent, conditional updates used by verify and reconcile:

- a duplicate event, or two workers running one event, cannot capture or refund twice. Capture is locked per checkout and the provider refuses a second capture; refund status moves are conditional.
- an old `payment.failed` that arrives after `payment.captured` reads "captured" from the provider. Statuses only move forward, so nothing is undone.
- a `refund.processed` that arrives before `refund.created` behaves the same way.

## 3. Recovery

| Problem                                              | What happens                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Redis down when the event arrived                    | The event is saved as `RECEIVED`. The `sweep` job (every minute) queues events left waiting for 2 minutes or more   |
| Provider down while processing                       | The job is retried with backoff                                                                                     |
| Still failing after the last retry                   | `DEAD`: listed at `GET /webhook-events?status=DEAD`                                                                 |
| Fixed later                                          | `POST /webhook-events/:id/replay` (admin, audited): back to `RECEIVED`, `replays + 1`, new job                      |
| Our server crashed after the insert, before queueing | The sweep picks it up                                                                                               |
| Webhooks never configured                            | Payments and refunds still finish: verify, reconcile, the stuck-payment job and the refund job all ask the provider |

## Tests

`tests/unit/webhooks-refunds.test.ts`:

- Razorpay and Stripe signature checks: a valid signature, a wrong key, a changed body, a missing header, an old timestamp, rotated secrets and a malformed body.
- Event mapping.

`tests/integration/webhooks.test.ts`:

- A bad signature is refused and nothing is stored.
- The endpoint answers 503 when no secret is set.
- A payment whose browser never came back is captured from the webhook.
- A duplicate event is stored once and acted on once, even with two workers.
- An older `failed` event does not undo `captured`.
- Refund webhooks in reverse order still complete the refund.
- Events about payments and refunds that aren't ours are ignored.
- Stripe signing, including a replayed (too old) signature.
- Retry → sweep → DEAD → admin replay → processed.
- The inbox endpoints are admin only.
