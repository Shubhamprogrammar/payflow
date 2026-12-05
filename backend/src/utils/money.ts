import { BASIS_POINTS_PER_UNIT, MAX_AMOUNT_MINOR } from "../config/constants.js";
import type { CurrencyCode, Money } from "../types/api.js";

/**
 * Integer money primitives. Every amount is an integer count of minor units
 * (paise for INR). No function here performs floating-point arithmetic on money:
 * multiplication and division go through BigInt with an explicit rounding mode.
 *
 * All functions are pure and return new frozen values.
 */

export type RoundingMode = "HALF_UP" | "HALF_EVEN" | "DOWN" | "UP";

const assertValidAmount = (amountPaise: number): void => {
  if (!Number.isSafeInteger(amountPaise)) {
    throw new RangeError(`Money amount must be a safe integer of minor units, got ${amountPaise}`);
  }
  if (Math.abs(amountPaise) > MAX_AMOUNT_MINOR) {
    throw new RangeError(`Money amount ${amountPaise} exceeds the supported maximum`);
  }
};

const assertSameCurrency = (a: Money, b: Money): void => {
  if (a.currency !== b.currency) {
    throw new TypeError(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
};

export const createMoney = (amountPaise: number, currency: CurrencyCode): Money => {
  assertValidAmount(amountPaise);
  // Normalise -0 so equality and serialization are predictable.
  return Object.freeze({ amountPaise: amountPaise === 0 ? 0 : amountPaise, currency });
};

export const zeroMoney = (currency: CurrencyCode): Money => createMoney(0, currency);

export const addMoney = (a: Money, b: Money): Money => {
  assertSameCurrency(a, b);
  return createMoney(a.amountPaise + b.amountPaise, a.currency);
};

export const subtractMoney = (a: Money, b: Money): Money => {
  assertSameCurrency(a, b);
  return createMoney(a.amountPaise - b.amountPaise, a.currency);
};

export const sumMoney = (items: readonly Money[], currency: CurrencyCode): Money =>
  items.reduce((total, item) => addMoney(total, item), zeroMoney(currency));

export const isMoneyEqual = (a: Money, b: Money): boolean =>
  a.currency === b.currency && a.amountPaise === b.amountPaise;

/**
 * Integer division of a non-negative numerator by a positive denominator with the
 * given rounding mode. Operates entirely in BigInt.
 */
export const divideRounded = (
  numerator: bigint,
  denominator: bigint,
  mode: RoundingMode,
): bigint => {
  if (denominator <= 0n) throw new RangeError("Denominator must be positive");
  if (numerator < 0n) throw new RangeError("Numerator must be non-negative");

  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder === 0n) return quotient;

  switch (mode) {
    case "DOWN":
      return quotient;
    case "UP":
      return quotient + 1n;
    case "HALF_UP":
      return remainder * 2n >= denominator ? quotient + 1n : quotient;
    case "HALF_EVEN": {
      const doubled = remainder * 2n;
      if (doubled > denominator) return quotient + 1n;
      if (doubled < denominator) return quotient;
      return quotient % 2n === 0n ? quotient : quotient + 1n;
    }
  }
};

/**
 * Applies a basis-point rate (1 bp = 0.01%) to an amount, e.g. a 10% commission
 * is `applyBasisPoints(amount, 1000)`. Rounding is symmetric around zero so that
 * a reversal of a negative amount mirrors the original exactly.
 */
export const applyBasisPoints = (
  money: Money,
  basisPoints: number,
  mode: RoundingMode = "HALF_UP",
): Money => {
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > BASIS_POINTS_PER_UNIT) {
    throw new RangeError(`Basis points must be an integer in [0, 10000], got ${basisPoints}`);
  }
  const sign = money.amountPaise < 0 ? -1n : 1n;
  const magnitude = BigInt(Math.abs(money.amountPaise));
  const result = divideRounded(
    magnitude * BigInt(basisPoints),
    BigInt(BASIS_POINTS_PER_UNIT),
    mode,
  );
  return createMoney(Number(sign * result), money.currency);
};

/**
 * Splits `total` into parts proportional to `weights` using the largest-remainder
 * method. The parts always sum exactly to `total` — no paise are created or lost.
 * Ties on the remainder go to the lower index, so the result is deterministic.
 *
 * Used for spreading checkout-level amounts (discounts, fees) across seller orders.
 */
export const allocateProportionally = (total: Money, weights: readonly number[]): Money[] => {
  if (weights.length === 0) throw new RangeError("At least one weight is required");
  if (total.amountPaise < 0) throw new RangeError("Only non-negative totals can be allocated");
  weights.forEach((weight) => {
    if (!Number.isSafeInteger(weight) || weight < 0) {
      throw new RangeError(`Weights must be non-negative safe integers, got ${weight}`);
    }
  });
  const weightSum = weights.reduce((sum, weight) => sum + BigInt(weight), 0n);
  if (weightSum === 0n) throw new RangeError("Weights must not all be zero");

  const totalBig = BigInt(total.amountPaise);
  const shares = weights.map((weight, index) => {
    const exact = totalBig * BigInt(weight);
    return { index, floor: exact / weightSum, remainder: exact % weightSum };
  });

  const allocated = shares.reduce((sum, share) => sum + share.floor, 0n);
  const leftover = Number(totalBig - allocated); // < weights.length, so a safe number

  const bonusIndexes = new Set(
    [...shares]
      .sort((a, b) =>
        a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
      )
      .slice(0, leftover)
      .map((share) => share.index),
  );

  return shares.map((share) =>
    createMoney(Number(share.floor + (bonusIndexes.has(share.index) ? 1n : 0n)), total.currency),
  );
};
