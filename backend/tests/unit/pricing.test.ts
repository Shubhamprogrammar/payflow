import { describe, expect, it } from "vitest";
import { hasPermission } from "../../src/config/constants.js";
import {
  couponDiscount,
  priceOrder,
  resolveCommissionBps,
  splitInclusiveTax,
  sumOrderTotals,
  type PricingCoupon,
  type PricingLine,
} from "../../src/utils/pricing.js";
import { testConfig } from "../helpers/test-app.js";

const line = (overrides: Partial<PricingLine> = {}): PricingLine => ({
  unitPricePaise: 10_000,
  quantity: 1,
  taxRateBps: 0,
  commissionBps: 1_000,
  shippingPaise: 0,
  ...overrides,
});

describe("splitInclusiveTax", () => {
  it("takes the gst out of a tax-inclusive price", () => {
    // 118.00 with 18% gst = 100.00 + 18.00
    expect(splitInclusiveTax(11_800, 1_800)).toEqual({ taxablePaise: 10_000, taxPaise: 1_800 });
    // 999.00 with 18%: 846.61 + 152.39 (rounded to the nearest paisa)
    expect(splitInclusiveTax(99_900, 1_800)).toEqual({ taxablePaise: 84_661, taxPaise: 15_239 });
  });

  it("gives zero tax for a 0% rate or a zero amount", () => {
    expect(splitInclusiveTax(5_000, 0)).toEqual({ taxablePaise: 5_000, taxPaise: 0 });
    expect(splitInclusiveTax(0, 1_800)).toEqual({ taxablePaise: 0, taxPaise: 0 });
  });
});

describe("couponDiscount", () => {
  const percent: PricingCoupon = {
    code: "TEN",
    kind: "PERCENT",
    percentBps: 1_000,
    maxDiscountPaise: null,
    amountPaise: null,
    minOrderPaise: 0,
  };

  it("rounds percent discounts down, never giving more than promised", () => {
    expect(couponDiscount(percent, 99_999, "INR")).toEqual({ discountPaise: 9_999 });
  });

  it("caps percent discounts and never discounts below zero", () => {
    expect(couponDiscount({ ...percent, maxDiscountPaise: 5_000 }, 219_800, "INR")).toEqual({
      discountPaise: 5_000,
    });
    const flat = { ...percent, kind: "FLAT" as const, percentBps: null, amountPaise: 50_000 };
    expect(couponDiscount(flat, 30_000, "INR")).toEqual({ discountPaise: 30_000 });
  });

  it("explains when the minimum order is not met", () => {
    const result = couponDiscount({ ...percent, minOrderPaise: 100_000 }, 99_999, "INR");
    expect(result).toHaveProperty("problem");
  });
});

describe("priceOrder", () => {
  it("prices lines with tax, shipping and commission", () => {
    const { lines, totals } = priceOrder(
      [
        line({ unitPricePaise: 109_900, quantity: 2, taxRateBps: 500, shippingPaise: 5_000 }),
        line({ unitPricePaise: 49_900, taxRateBps: 1_800 }),
      ],
      0,
      "INR",
    );
    expect(lines[0]).toEqual({
      grossPaise: 219_800,
      discountPaise: 0,
      netPaise: 219_800,
      taxablePaise: 209_333,
      taxPaise: 10_467,
      commissionPaise: 20_933,
    });
    expect(totals).toEqual({
      itemsSubtotalPaise: 269_700,
      discountPaise: 0,
      shippingPaise: 5_000,
      totalPaise: 274_700,
      taxPaise: 10_467 + 7_612,
      commissionPaise: 20_933 + 4_229,
      sellerNetPaise: 274_700 - (10_467 + 7_612) - 25_162,
    });
  });

  it("shares a discount across lines by value, to the exact paisa", () => {
    const { lines, totals } = priceOrder(
      [line({ unitPricePaise: 1 }), line({ unitPricePaise: 1 }), line({ unitPricePaise: 1 })],
      2,
      "INR",
    );
    expect(lines.map((l) => l.discountPaise)).toEqual([1, 1, 0]);
    expect(totals.totalPaise).toBe(1);
  });

  it("refuses a discount bigger than the items", () => {
    expect(() => priceOrder([line()], 10_001, "INR")).toThrow(RangeError);
    expect(() => priceOrder([], 0, "INR")).toThrow(RangeError);
  });

  it("keeps every total consistent for many random orders", () => {
    // small deterministic generator, so a failure can be reproduced
    let seed = 42;
    const random = (max: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % max;
    };
    const rates = [0, 500, 1_800, 4_000];

    for (let run = 0; run < 300; run++) {
      const lines = Array.from({ length: 1 + random(5) }, () =>
        line({
          unitPricePaise: 1 + random(500_000),
          quantity: 1 + random(10),
          taxRateBps: rates[random(rates.length)] ?? 0,
          commissionBps: random(5_001),
          shippingPaise: random(10_000),
        }),
      );
      const subtotal = lines.reduce((sum, l) => sum + l.unitPricePaise * l.quantity, 0);
      const discount = random(subtotal + 1);
      const { lines: priced, totals } = priceOrder(lines, discount, "INR");

      const sum = (pick: (l: (typeof priced)[number]) => number) =>
        priced.reduce((total, l) => total + pick(l), 0);
      expect(sum((l) => l.discountPaise)).toBe(discount);
      expect(sum((l) => l.netPaise) + totals.shippingPaise).toBe(totals.totalPaise);
      expect(totals.totalPaise).toBe(subtotal - discount + totals.shippingPaise);
      for (const l of priced) {
        expect(l.taxablePaise + l.taxPaise).toBe(l.netPaise);
        expect(l.taxPaise).toBeGreaterThanOrEqual(0);
        expect(l.commissionPaise).toBeLessThanOrEqual(l.taxablePaise);
      }
      expect(totals.sellerNetPaise + totals.taxPaise + totals.commissionPaise).toBe(
        totals.totalPaise,
      );
    }
  });
});

describe("sumOrderTotals", () => {
  it("adds up the seller orders of one checkout", () => {
    const a = priceOrder([line({ shippingPaise: 100 })], 0, "INR").totals;
    const b = priceOrder([line({ unitPricePaise: 500 })], 50, "INR").totals;
    expect(sumOrderTotals([a, b], "INR")).toEqual({
      itemsSubtotalPaise: 10_500,
      discountPaise: 50,
      shippingPaise: 100,
      totalPaise: 10_550,
      taxPaise: 0,
      commissionPaise: 1_000 + 45,
      sellerNetPaise: 10_550 - 1_045,
    });
  });
});

describe("resolveCommissionBps", () => {
  const rules = [
    { scope: "GLOBAL" as const, category: null, sellerId: null, rateBps: 1_200 },
    { scope: "CATEGORY" as const, category: "fashion", sellerId: null, rateBps: 1_500 },
    { scope: "SELLER" as const, category: null, sellerId: "s1", rateBps: 500 },
  ];

  it("picks the most specific rule", () => {
    expect(resolveCommissionBps(rules, { sellerId: "s1", category: "fashion" }, 1_000)).toBe(500);
    expect(resolveCommissionBps(rules, { sellerId: "s2", category: "fashion" }, 1_000)).toBe(1_500);
    expect(resolveCommissionBps(rules, { sellerId: "s2", category: "books" }, 1_000)).toBe(1_200);
    expect(resolveCommissionBps([], { sellerId: "s2", category: "books" }, 1_000)).toBe(1_000);
  });
});

describe("checkout permissions and config", () => {
  it("lets customers and sellers check out, sellers see their sales, admins see all", () => {
    expect(hasPermission("CUSTOMER", "checkout:use")).toBe(true);
    expect(hasPermission("CUSTOMER", "orders:sell")).toBe(false);
    expect(hasPermission("SELLER", "orders:sell")).toBe(true);
    expect(hasPermission("SELLER", "coupons:manage-own")).toBe(true);
    expect(hasPermission("ADMIN", "orders:read-all")).toBe(true);
    expect(hasPermission("ADMIN", "checkout:use")).toBe(false);
    expect(hasPermission("SELLER", "commissions:manage")).toBe(false);
  });

  it("reads the checkout settings with safe defaults and limits", () => {
    expect(testConfig().checkout).toEqual({ ttlMinutes: 15, defaultCommissionBps: 1_000 });
    expect(testConfig().jobs.runWorkers).toBe(true);
    expect(testConfig({ RUN_WORKERS: "false" }).jobs.runWorkers).toBe(false);
    expect(() => testConfig({ CHECKOUT_TTL_MINUTES: "1" })).toThrow(/CHECKOUT_TTL_MINUTES/);
    expect(() => testConfig({ DEFAULT_COMMISSION_BPS: "9000" })).toThrow(/DEFAULT_COMMISSION_BPS/);
  });
});
