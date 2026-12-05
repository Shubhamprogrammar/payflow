import { describe, expect, it } from "vitest";
import {
  addMoney,
  allocateProportionally,
  applyBasisPoints,
  createMoney,
  divideRounded,
  subtractMoney,
  sumMoney,
} from "../../src/utils/money.js";

const inr = (amountPaise: number) => createMoney(amountPaise, "INR");

describe("createMoney", () => {
  it("accepts integer paise and normalises -0", () => {
    expect(inr(12_345)).toEqual({ amountPaise: 12_345, currency: "INR" });
    expect(Object.is(inr(-0).amountPaise, 0)).toBe(true);
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, 1e16])("rejects %s", (amount) => {
    expect(() => inr(amount)).toThrow(RangeError);
  });

  it("returns frozen values", () => {
    expect(Object.isFrozen(inr(1))).toBe(true);
  });
});

describe("arithmetic", () => {
  it("adds, subtracts and sums without floating point drift", () => {
    // 0.1 + 0.2 in rupees: 10 + 20 paise is exactly 30 paise.
    expect(addMoney(inr(10), inr(20)).amountPaise).toBe(30);
    expect(subtractMoney(inr(100), inr(250)).amountPaise).toBe(-150);
    expect(sumMoney([inr(1), inr(2), inr(3)], "INR").amountPaise).toBe(6);
    expect(sumMoney([], "INR").amountPaise).toBe(0);
  });

  it("refuses to mix currencies", () => {
    expect(() => addMoney(inr(1), createMoney(1, "USD"))).toThrow(/Currency mismatch/);
  });
});

describe("divideRounded", () => {
  it.each([
    ["DOWN", 25n, 10n, 2n],
    ["UP", 21n, 10n, 3n],
    ["HALF_UP", 25n, 10n, 3n],
    ["HALF_UP", 24n, 10n, 2n],
    ["HALF_EVEN", 25n, 10n, 2n],
    ["HALF_EVEN", 35n, 10n, 4n],
    ["HALF_EVEN", 26n, 10n, 3n],
  ] as const)("%s %d/%d = %d", (mode, numerator, denominator, expected) => {
    expect(divideRounded(numerator, denominator, mode)).toBe(expected);
  });

  it("rejects invalid operands", () => {
    expect(() => divideRounded(1n, 0n, "DOWN")).toThrow(RangeError);
    expect(() => divideRounded(-1n, 2n, "DOWN")).toThrow(RangeError);
  });
});

describe("applyBasisPoints", () => {
  it("computes a 10% commission (1000 bps)", () => {
    expect(applyBasisPoints(inr(99_900), 1000).amountPaise).toBe(9_990);
  });

  it("rounds half up by default and supports other modes", () => {
    // 12.5% of 4 paise = exactly 0.5 paise: the rounding mode decides.
    expect(applyBasisPoints(inr(4), 1250).amountPaise).toBe(1);
    expect(applyBasisPoints(inr(4), 1250, "HALF_EVEN").amountPaise).toBe(0);
    expect(applyBasisPoints(inr(4), 1250, "DOWN").amountPaise).toBe(0);
  });

  it("is symmetric for negative amounts (reversals mirror originals)", () => {
    const original = applyBasisPoints(inr(1_005), 1000);
    const reversal = applyBasisPoints(inr(-1_005), 1000);
    expect(reversal.amountPaise).toBe(-original.amountPaise);
  });

  it("handles the maximum amount without precision loss", () => {
    expect(applyBasisPoints(inr(10_000_000_000_000), 9_999).amountPaise).toBe(9_999_000_000_000);
  });

  it.each([-1, 10_001, 12.5])("rejects invalid basis points %s", (bps) => {
    expect(() => applyBasisPoints(inr(100), bps)).toThrow(RangeError);
  });
});

describe("allocateProportionally", () => {
  it("splits evenly and gives leftover paise to the earliest largest remainders", () => {
    const parts = allocateProportionally(inr(100), [1, 1, 1]);
    expect(parts.map((part) => part.amountPaise)).toEqual([34, 33, 33]);
  });

  it("respects weights", () => {
    const parts = allocateProportionally(inr(1_000), [50_000, 30_000, 20_000]);
    expect(parts.map((part) => part.amountPaise)).toEqual([500, 300, 200]);
  });

  it("allows zero weights", () => {
    const parts = allocateProportionally(inr(10), [0, 3, 0, 7]);
    expect(parts.map((part) => part.amountPaise)).toEqual([0, 3, 0, 7]);
  });

  it("always conserves the total (randomised check)", () => {
    let seed = 42;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed;
    };
    for (let run = 0; run < 500; run += 1) {
      const total = random() % 10_000_000;
      const weights = Array.from({ length: 1 + (random() % 8) }, () => random() % 100_000);
      if (!weights.some((weight) => weight > 0)) weights[0] = 1;
      const parts = allocateProportionally(inr(total), weights);
      expect(parts.reduce((sum, part) => sum + part.amountPaise, 0)).toBe(total);
      parts.forEach((part) => {
        expect(part.amountPaise).toBeGreaterThanOrEqual(0);
      });
    }
  });

  it("rejects invalid input", () => {
    expect(() => allocateProportionally(inr(10), [])).toThrow(RangeError);
    expect(() => allocateProportionally(inr(10), [0, 0])).toThrow(RangeError);
    expect(() => allocateProportionally(inr(10), [1.5])).toThrow(RangeError);
    expect(() => allocateProportionally(inr(-10), [1])).toThrow(RangeError);
  });
});
