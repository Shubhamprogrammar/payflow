import type { PaymentStatus } from "../config/constants.js";

// every move a payment may make. anything not listed is refused, so a status
// can never be set by hand to whatever someone wants.
//
// CREATED     our record exists, the provider order does not yet
// PENDING     provider order exists, waiting for the customer
// AUTHORIZED  the customer's bank approved it, we are capturing it
// CAPTURED    the money is ours (the only status that fulfils orders)
// FAILED      the last try failed; the customer may try again on the same order
// CANCELLED   the checkout closed (expired, cancelled, replaced) before payment
export const PAYMENT_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  CREATED: ["PENDING", "FAILED", "CANCELLED"],
  PENDING: ["AUTHORIZED", "CAPTURED", "FAILED", "CANCELLED"],
  // a failed try can be followed by a good one on the same provider order
  FAILED: ["PENDING", "AUTHORIZED", "CAPTURED", "CANCELLED"],
  // capture refused for good -> FAILED, and the bank releases the hold
  AUTHORIZED: ["CAPTURED", "FAILED"],
  // refunds (phase 7): partial ones keep the status until the last paisa goes back
  CAPTURED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  PARTIALLY_REFUNDED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  CANCELLED: [],
  REFUNDED: [],
};

export const canTransition = (from: PaymentStatus, to: PaymentStatus) =>
  PAYMENT_TRANSITIONS[from].includes(to);

// the statuses a payment may be in to move to `to` (used as a database filter,
// so the check and the write happen in one atomic update)
export const statusesThatCanBecome = (to: PaymentStatus) =>
  (Object.keys(PAYMENT_TRANSITIONS) as PaymentStatus[]).filter((from) => canTransition(from, to));
