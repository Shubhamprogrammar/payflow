import { describe, expect, it } from "vitest";
import { hasPermission } from "../../src/config/constants.js";
import {
  averagePaise,
  bucketKeys,
  bucketOf,
  fillSeries,
  rateBps,
} from "../../src/utils/analytics.js";
import { cancellationRefund, whyNot } from "../../src/utils/booking.js";
import { formatAmount, formatSlot, messageFor } from "../../src/utils/notifications.js";

const HOUR = 3_600_000;
const NOW = new Date("2026-12-08T06:00:00Z");
const rules = { cancelCutoffHours: 24, maxReschedules: 2 };
const booking = (startsInHours: number, rescheduleCount = 0) => ({
  slotStart: new Date(NOW.getTime() + startsInHours * HOUR),
  slotEnd: new Date(NOW.getTime() + (startsInHours + 1) * HOUR),
  rescheduleCount,
});

describe("booking rules", () => {
  it("lets customers cancel and reschedule only before the cutoff", () => {
    expect(whyNot("cancel", "CUSTOMER", booking(24), NOW, rules)).toBeNull();
    expect(whyNot("cancel", "CUSTOMER", booking(23.9), NOW, rules)).toMatch(
      /cancelled up to 24 hours before/,
    );
    expect(whyNot("reschedule", "CUSTOMER", booking(2), NOW, rules)).toMatch(
      /rescheduled up to 24/,
    );
    // a zero cutoff still needs the booking not to have started
    expect(
      whyNot("cancel", "CUSTOMER", booking(-0.1), NOW, { ...rules, cancelCutoffHours: 0 }),
    ).toMatch(/up to 0 hours/);
  });

  it("limits customer reschedules but not the seller's", () => {
    expect(whyNot("reschedule", "CUSTOMER", booking(48, 1), NOW, rules)).toBeNull();
    expect(whyNot("reschedule", "CUSTOMER", booking(48, 2), NOW, rules)).toMatch(/at most 2 times/);
    expect(whyNot("reschedule", "SELLER", booking(48, 5), NOW, rules)).toBeNull();
  });

  it("lets sellers and admins cancel until the end", () => {
    expect(whyNot("cancel", "SELLER", booking(1), NOW, rules)).toBeNull();
    expect(whyNot("cancel", "ADMIN", booking(-0.5), NOW, rules)).toBeNull();
    expect(whyNot("cancel", "SELLER", booking(-1), NOW, rules)).toBe(
      "This booking has already ended",
    );
  });

  it("completes once started and marks no-shows once ended", () => {
    expect(whyNot("complete", "SELLER", booking(0.1), NOW, rules)).toMatch(/once it has started/);
    expect(whyNot("complete", "SELLER", booking(0), NOW, rules)).toBeNull();
    expect(whyNot("no-show", "SELLER", booking(-0.5), NOW, rules)).toMatch(
      /once the booking has ended/,
    );
    expect(whyNot("no-show", "SELLER", booking(-1), NOW, rules)).toBeNull();
  });

  it("refunds the line, capped by what is left, and nothing below the minimum", () => {
    const line = { netPaise: 150_000, shippingPaise: 0 };
    expect(cancellationRefund(line, 300_000)).toBe(150_000);
    expect(cancellationRefund(line, 40_000)).toBe(40_000);
    expect(cancellationRefund(line, 99)).toBe(0);
    expect(cancellationRefund(line, -5)).toBe(0);
    expect(cancellationRefund({ netPaise: 1_000, shippingPaise: 500 }, 10_000)).toBe(1_500);
  });
});

describe("notification wording", () => {
  it("formats money and slots for people", () => {
    expect(formatAmount(150_000, "INR")).toBe("₹1,500.00");
    expect(formatAmount(1_234_567_89, "INR")).toBe("₹12,34,567.89");
    expect(formatAmount(2_500, "USD")).toBe("$25.00");
    // the comma after the month differs between icu versions
    expect(formatSlot(new Date("2026-12-12T04:30:00Z"), "Asia/Kolkata")).toMatch(
      /^Sat, 12 Dec,? 2026, 10:00 am$/i,
    );
  });

  it("writes every message from plain facts", () => {
    expect(
      messageFor("ORDER_PAID", {
        amountPaise: 20_000,
        currency: "INR",
        orderNumbers: ["PF-1", "PF-2"],
      }),
    ).toEqual({
      title: "Payment received",
      body: "We received ₹200.00 for order PF-1, PF-2. Thank you!",
    });
    expect(
      messageFor("BOOKING_CANCELLED", {
        productTitle: "Haircut",
        slot: "Sat, 12 Dec 2026, 10:00 am",
        byWhom: "the store",
        reason: "Closed for a holiday",
        amountPaise: 50_000,
        currency: "INR",
      }).body,
    ).toBe(
      "Haircut on Sat, 12 Dec 2026, 10:00 am was cancelled by the store. Reason: Closed for a holiday ₹500.00 is being refunded.",
    );
    // no refund sentence when nothing is refunded
    expect(
      messageFor("BOOKING_CANCELLED", {
        productTitle: "Haircut",
        slot: "x",
        byWhom: "the customer",
      }).body,
    ).toBe("Haircut on x was cancelled by the customer.");
    expect(
      messageFor("PAYOUT_FAILED", { amountPaise: 100, currency: "INR", reason: "Account closed" })
        .body,
    ).toMatch(/next payout\. Reason: Account closed$/);
    expect(messageFor("SELLER_REJECTED", {}).body).toBe(
      "Your seller application was not approved.",
    );
  });
});

describe("analytics helpers", () => {
  it("puts days in their week (monday) and month", () => {
    expect(bucketOf("2026-12-10", "day")).toBe("2026-12-10");
    // 10 dec 2026 is a thursday; its monday is the 7th
    expect(bucketOf("2026-12-10", "week")).toBe("2026-12-07");
    expect(bucketOf("2026-12-07", "week")).toBe("2026-12-07");
    expect(bucketOf("2026-12-13", "week")).toBe("2026-12-07");
    expect(bucketOf("2026-12-31", "month")).toBe("2026-12-01");
  });

  it("lists every period in the window, in the report's time zone", () => {
    // 18:30 utc is midnight in india: three indian days
    const from = new Date("2026-12-06T18:30:00Z");
    const to = new Date("2026-12-09T18:30:00Z");
    expect(bucketKeys(from, to, "day", "Asia/Kolkata")).toEqual([
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
    ]);
    expect(bucketKeys(from, to, "day", "UTC")).toEqual([
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
    ]);
    expect(
      bucketKeys(
        new Date("2026-11-20T00:00:00Z"),
        new Date("2027-01-02T00:00:00Z"),
        "month",
        "UTC",
      ),
    ).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"]);
  });

  it("fills empty periods and divides safely", () => {
    const rows = new Map([["b", { orders: 2 }]]);
    expect(fillSeries(["a", "b", "c"], rows, { orders: 0 })).toEqual([
      { period: "a", orders: 0 },
      { period: "b", orders: 2 },
      { period: "c", orders: 0 },
    ]);
    expect(rateBps(1, 3)).toBe(3_333);
    expect(rateBps(5, 0)).toBe(0);
    expect(averagePaise(1_000, 3)).toBe(333);
    expect(averagePaise(1_000, 0)).toBe(0);
  });
});

describe("permissions for bookings, notifications and analytics", () => {
  it("gives each role what it needs and no more", () => {
    expect(hasPermission("CUSTOMER", "bookings:read-own")).toBe(true);
    expect(hasPermission("CUSTOMER", "bookings:manage-own")).toBe(false);
    expect(hasPermission("SELLER", "bookings:manage-own")).toBe(true);
    expect(hasPermission("SELLER", "bookings:manage")).toBe(false);
    expect(hasPermission("ADMIN", "bookings:manage")).toBe(true);
    for (const role of ["CUSTOMER", "SELLER", "ADMIN", "SUPER_ADMIN"] as const) {
      expect(hasPermission(role, "notifications:read-own")).toBe(true);
    }
    expect(hasPermission("SELLER", "analytics:read-own")).toBe(true);
    expect(hasPermission("SELLER", "analytics:read-all")).toBe(false);
    expect(hasPermission("CUSTOMER", "analytics:read-own")).toBe(false);
    expect(hasPermission("ADMIN", "analytics:read-all")).toBe(true);
  });
});
