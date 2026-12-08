# Bookings

What happens to a service booking after it is paid. Code: `services/booking.service.ts`, `utils/booking.ts` (pure rules, unit tested), `controllers/booking.controller.ts`, `routes/booking.routes.ts`, `models/booking.model.ts`. Booking at checkout (holding a slot) is in [architecture.md](architecture.md#checkout-flow-and-background-jobs).

## Lifecycle

```text
checkout ─▶ HELD ──paid──▶ CONFIRMED ──┬─ cancel ─────────▶ CANCELLED (place given back, line refunded)
              │                        ├─ reschedule ─────▶ CONFIRMED (another slot)
              └─ not paid ─▶ RELEASED   ├─ complete ───────▶ COMPLETED (by the seller, an admin, or the job)
                                       └─ no-show ────────▶ NO_SHOW
```

Every change is one conditional update on `{ _id, status: CONFIRMED, slotStart: <the slot read> }`, so two people (or a double click) can never both change one booking. The second gets `409`.

## Who may do what

| Action     | Customer (`bookings:read-own`)                                | Seller, own stores (`bookings:manage-own`) | Admin (`bookings:manage`) |
| ---------- | ------------------------------------------------------------- | ------------------------------------------ | ------------------------- |
| Cancel     | Up to `BOOKING_CANCEL_CUTOFF_HOURS` (24) before the start     | Until the booking ends                     | Until the booking ends    |
| Reschedule | Up to the cutoff, at most `BOOKING_MAX_RESCHEDULES` (2) times | Until it ends, no limit                    | Until it ends, no limit   |
| Complete   | –                                                             | Once it has started                        | Once it has started       |
| No-show    | –                                                             | Once it has ended                          | Once it has ended         |

Inside the cutoff, a customer can't cancel, but can still ask the store for a refund through the normal [refund flow](refund-engine.md). The rules are `whyNot()` in `utils/booking.ts`, and the reasons in the `409` say what to do.

## Cancelling

In **one transaction**:

1. The booking becomes `CANCELLED` (with who and why).
2. The slot's counter gives the place back.
3. A refund of the booking's order line is created, already `APPROVED`.
4. A `booking.cancelled` outbox event and an audit entry are written.

The refund is for what the buyer paid for that line (`netPaise + shippingPaise`), capped by what is still refundable on the order, and only if it is at least ₹1.00. Its reason is `BOOKING_CANCELLED` (system-set; customers can't choose it).

After the commit, the refund is sent to the provider (`submitRefund`). If the provider doesn't answer, the cancellation still stands: the refund waits as `APPROVED`/`PROCESSING`, and the refund job sends or checks it again ([refund-engine.md](refund-engine.md)). Commission and GST go back with the refund's usual split, and the ledger books it from `refund.succeeded`.

A booking links to its order line through `orderItemId`, set at checkout. Bookings made before that field existed are matched on the product and the slot that was bought.

## Rescheduling

In one transaction:

1. Take a place in the new slot (upsert its counter, then `$inc` only while `booked < capacity`).
2. Move the booking, conditional on its current slot.
3. Free the old place.
4. Write a `booking.rescheduled` event and an audit entry.

If the new slot is full, nothing changes. The new time must be a real slot of the service's current availability (`isBookableSlot`), in the future and inside the booking window. The order line keeps the slot that was bought (orders are immutable); `history` records every move with who made it.

## Completing

Sellers mark `COMPLETED` (from the start) or `NO_SHOW` (from the end). The checkout-expiry queue's `complete-bookings` job, every 15 minutes, completes `CONFIRMED` bookings that ended more than `BOOKING_AUTO_COMPLETE_HOURS` (48) ago, with `completedBy: SYSTEM`. A no-show keeps its payment.

## Notifications

`booking.cancelled` and `booking.rescheduled` tell the other side: a customer's change goes to the seller, a seller's to the customer, an admin's to both ([notifications.md](notifications.md)).

## Tests

- **Unit:** `tests/unit/bookings-notifications-analytics.test.ts`
  - cutoffs
  - reschedule limits
  - seller and admin windows
  - complete / no-show timing
  - refund amount, cap and minimum
- **Integration:** `tests/integration/bookings.test.ts`
  - customer cancel: place freed, line refunded, idempotent, re-bookable
  - cutoff refusal and seller cancel
  - ownership (404) and permissions (403)
  - partial refund of one line in a two-booking order
  - provider timeout, then the refund job finishes it
  - reschedule: free, full (no overbooking), same slot, off-grid, limits, seller moves, history
  - complete, no-show and auto-complete
  - lists per role and admin cancel
