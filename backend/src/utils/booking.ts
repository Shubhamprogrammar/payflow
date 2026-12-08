import { REFUND_LIMITS, type BookingActor } from "../config/constants.js";

// pure booking rules: who may change a booking, and when. no database here,
// so they are unit tested. times are compared in milliseconds.

const HOUR = 3_600_000;

export type BookingAction = "cancel" | "reschedule" | "complete" | "no-show";

interface BookingTimes {
  slotStart: Date;
  slotEnd: Date;
  rescheduleCount: number;
}

interface Rules {
  cancelCutoffHours: number;
  maxReschedules: number;
}

// null when allowed, otherwise the reason shown to the person
export const whyNot = (
  action: BookingAction,
  actor: BookingActor,
  booking: BookingTimes,
  now: Date,
  rules: Rules,
): string | null => {
  const start = booking.slotStart.getTime();
  const end = booking.slotEnd.getTime();
  const t = now.getTime();

  if (action === "complete") {
    return t >= start ? null : "A booking can be completed once it has started";
  }
  if (action === "no-show") {
    return t >= end ? null : "A no-show can be marked once the booking has ended";
  }
  if (actor === "CUSTOMER") {
    // customers: only well before the start, so the seller can fill the place
    if (start - t < rules.cancelCutoffHours * HOUR) {
      const verb = action === "cancel" ? "cancelled" : "rescheduled";
      return `Bookings can be ${verb} up to ${rules.cancelCutoffHours} hours before the start. Ask the store for a refund instead`;
    }
    if (action === "reschedule" && booking.rescheduleCount >= rules.maxReschedules) {
      return `A booking can be rescheduled at most ${rules.maxReschedules} times`;
    }
    return null;
  }
  // sellers and admins: until the booking is over
  return t < end ? null : "This booking has already ended";
};

// what a cancelled booking gives back: what the buyer paid for that line,
// never more than is still refundable on the order. below the provider's
// smallest refund there is nothing to send.
export const cancellationRefund = (
  line: { netPaise: number; shippingPaise: number },
  refundableLeft: number,
) => {
  const amount = Math.min(line.netPaise + line.shippingPaise, Math.max(refundableLeft, 0));
  return amount >= REFUND_LIMITS.MIN_AMOUNT_PAISE ? amount : 0;
};
