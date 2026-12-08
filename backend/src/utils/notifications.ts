import type { NotificationType } from "../config/constants.js";

// the words of every notification, from plain data. no database here, so the
// wording is unit tested and the service only gathers the facts.

// display only (never arithmetic): 150000 INR -> "₹1,500.00"
export const formatAmount = (paise: number, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(paise / 100);

// "Sat, 12 Dec 2026, 10:00 am" in the service's own time zone
export const formatSlot = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(at);

export interface MessageFacts {
  amountPaise?: number;
  currency?: string;
  orderNumbers?: string[];
  productTitle?: string;
  slot?: string;
  newSlot?: string;
  // who did it, in words: "the customer", "the store", "PayFlow support"
  byWhom?: string;
  reason?: string | null;
}

export interface Message {
  title: string;
  body: string;
}

const money = (f: MessageFacts) => formatAmount(f.amountPaise ?? 0, f.currency ?? "INR");
const orders = (f: MessageFacts) => (f.orderNumbers ?? []).join(", ");
const because = (f: MessageFacts) => (f.reason ? ` Reason: ${f.reason}` : "");

export const messageFor = (type: NotificationType, f: MessageFacts): Message => {
  switch (type) {
    case "ORDER_PAID":
      return {
        title: "Payment received",
        body: `We received ${money(f)} for order ${orders(f)}. Thank you!`,
      };
    case "NEW_ORDER":
      return {
        title: `New order ${orders(f)}`,
        body: `You have a new paid order ${orders(f)} worth ${money(f)}.`,
      };
    case "REFUND_REQUESTED":
      return {
        title: "Refund requested",
        body: `A customer asked for a refund of ${money(f)} on order ${orders(f)}. Please review it.`,
      };
    case "REFUND_APPROVED":
      return {
        title: "Refund approved",
        body: `Your refund of ${money(f)} on order ${orders(f)} was approved and is on its way.`,
      };
    case "REFUND_SUCCEEDED":
      return {
        title: "Refund sent",
        body: `${money(f)} was refunded to your original payment method. Banks can take 5-7 working days to show it.`,
      };
    case "BOOKING_CANCELLED":
      return {
        title: "Booking cancelled",
        body:
          `${f.productTitle ?? "A booking"} on ${f.slot ?? ""} was cancelled by ${f.byWhom ?? "someone"}.` +
          because(f) +
          ((f.amountPaise ?? 0) > 0 ? ` ${money(f)} is being refunded.` : ""),
      };
    case "BOOKING_RESCHEDULED":
      return {
        title: "Booking moved",
        body: `${f.productTitle ?? "A booking"} was moved by ${f.byWhom ?? "someone"} from ${f.slot ?? ""} to ${f.newSlot ?? ""}.`,
      };
    case "PAYOUT_PROCESSED":
      return {
        title: "Payout sent",
        body: `${money(f)} was paid out to your account.`,
      };
    case "PAYOUT_FAILED":
      return {
        title: "Payout failed",
        body: `A payout of ${money(f)} could not be made. The money stays in your balance and goes in the next payout.${because(f)}`,
      };
    case "SELLER_APPROVED":
      return {
        title: "You can start selling",
        body: "Your seller application was approved. Create your store and add products.",
      };
    case "SELLER_REJECTED":
      return {
        title: "Seller application not approved",
        body: `Your seller application was not approved.${because(f)}`,
      };
  }
};
