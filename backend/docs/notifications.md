# Notifications

In-app notifications and emails about orders, refunds, bookings, payouts and seller applications. Code: `services/notification.service.ts`, `utils/notifications.ts` (wording, unit tested), `jobs/notification.job.ts`, `controllers/notification.controller.ts`, `routes/notification.routes.ts`, `models/notification.model.ts`. Account emails (verification, password reset) are separate and always sent (`email.service.ts`).

## How it works

```text
payment / refund / booking / payout / seller service
   └─ writes an outbox event in its own transaction (already there for the ledger)
notification job "dispatch" (every 10 s)
   └─ event -> one notification per person who should know -> event.notifiedAt set
notification job "email" (every 30 s)
   └─ pending emails -> SMTP, with retries
```

Notifications read the **same outbox events** as the ledger, with their own progress field (`outboxEvents.notifiedAt`). So:

- Nothing that moved money can be missed, because the event commits with the change.
- A slow or broken mail server can never slow down or roll back a payment.
- Running the job twice is harmless. A unique index on `{ sourceEventId, userId, type }` drops a second copy, and an event is only marked after its notifications are saved.
- An event that keeps failing (for example, data missing) is given up after 5 tries with `notifyError` set, so it doesn't block the others. The [system status](deployment.md#monitoring) reports it.
- Events older than 3 days are never notified. A new install with an old outbox doesn't mail everyone about the past.

## Who hears what

| Event                                 | Notification                          | To                                                                                  |
| ------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------- |
| `payment.captured`                    | `ORDER_PAID`                          | The buyer                                                                           |
|                                       | `NEW_ORDER`                           | Each seller in the checkout                                                         |
| `refund.requested`                    | `REFUND_REQUESTED`                    | The store's seller                                                                  |
| `refund.approved`                     | `REFUND_APPROVED`                     | The buyer (not for booking cancellations: the booking notification already says it) |
| `refund.succeeded`                    | `REFUND_SUCCEEDED`                    | The buyer                                                                           |
| `booking.cancelled`                   | `BOOKING_CANCELLED`                   | The other side (customer ↔ seller); both after an admin's change                    |
| `booking.rescheduled`                 | `BOOKING_RESCHEDULED`                 | The other side; both after an admin's change                                        |
| `payout.processed`                    | `PAYOUT_PROCESSED`                    | The seller (written when the rail confirms the money moved)                         |
| `payout.failed`                       | `PAYOUT_FAILED`                       | The seller (a payout that was sent and failed)                                      |
| `seller.approved` / `seller.rejected` | `SELLER_APPROVED` / `SELLER_REJECTED` | The applicant                                                                       |

The wording comes from plain facts in `utils/notifications.ts` (`messageFor`), with money as `₹1,500.00` and booking times in the service's own time zone. Each notification has a `link`, a path in the web app.

## Emails

- A notification gets `email.status = PENDING` if the user is active and has `notifyByEmail` on (the default), otherwise `SKIPPED`. It is checked again just before sending.
- The sender claims one email at a time with a conditional update (`nextAttemptAt <= now`, then set 2 minutes ahead as a lock). Two senders never send the same email, and a sender that crashed leaves it free again.
- A failed send is retried after 1, 2, 4 and 8 minutes; after 5 tries it is `FAILED` (shown in the system status). The in-app notification stays either way.
- The text is the body, a link to the page, and how to turn the emails off.

## API (`notifications:read-own`, every role)

`GET /notifications/mine` (`unread=true` to filter, `meta.unread` total), `GET /notifications/mine/unread-count`, `POST /notifications/mine/:id/read` (keeps the first read time), `POST /notifications/mine/read-all`, `GET` / `PUT /notifications/preferences` (`{ notifyByEmail }`). The user always comes from the token. Details: [api-specification.md](api-specification.md#notifications).

## Tests

- **Unit:** money and slot formatting; every message shape.
- **Integration** (`tests/integration/notifications.test.ts`):
  - paid order → buyer and seller, once (two dispatch runs), emails with links
  - preferences: emails skipped, in-app kept
  - read one or all; another user's → 404
  - email retries → `FAILED` after 5
  - booking moved / cancelled → the right side, refund told once
  - seller approval and payouts
  - old events ignored
- `settlements.test.ts` checks that payouts write their events.
