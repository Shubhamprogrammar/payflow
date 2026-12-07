import { BASIS_POINTS_PER_UNIT, MAX_AMOUNT_MINOR, type CurrencyCode } from "../config/constants.js";
import type { Money } from "../types/api.js";

// all money is whole paise. we never use decimals for money because 0.1 + 0.2 !== 0.3,
// multiply/divide is done with BigInt so nothing gets lost.

export type RoundingMode = "HALF_UP" | "HALF_EVEN" | "DOWN" | "UP";

const checkAmount = (amountPaise: number) => {
  if (!Number.isSafeInteger(amountPaise)) {
    throw new RangeError(`Money amount must be a safe integer of minor units, got ${amountPaise}`);
  }
  if (Math.abs(amountPaise) > MAX_AMOUNT_MINOR) {
    throw new RangeError(`Money amount ${amountPaise} exceeds the supported maximum`);
  }
};

const checkSameCurrency = (a: Money, b: Money) => {
  if (a.currency !== b.currency) {
    throw new TypeError(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
};

export const createMoney = (amountPaise: number, currency: CurrencyCode): Money => {
  checkAmount(amountPaise);
  // turn -0 into 0
  return Object.freeze({ amountPaise: amountPaise === 0 ? 0 : amountPaise, currency });
};

export const addMoney = (a: Money, b: Money) => {
  checkSameCurrency(a, b);
  return createMoney(a.amountPaise + b.amountPaise, a.currency);
};

export const subtractMoney = (a: Money, b: Money) => {
  checkSameCurrency(a, b);
  return createMoney(a.amountPaise - b.amountPaise, a.currency);
};

// price x quantity. quantity must be a whole number (you cannot buy 1.5 items)
export const multiplyMoney = (money: Money, quantity: number) => {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RangeError(`Quantity must be a non-negative integer, got ${quantity}`);
  }
  return createMoney(Number(BigInt(money.amountPaise) * BigInt(quantity)), money.currency);
};

export const sumMoney = (items: Money[], currency: CurrencyCode) => {
  let total = createMoney(0, currency);
  for (const item of items) total = addMoney(total, item);
  return total;
};

// numerator / denominator, rounded the way `mode` says
export const divideRounded = (numerator: bigint, denominator: bigint, mode: RoundingMode) => {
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
      // exactly half: round to the even number
      return quotient % 2n === 0n ? quotient : quotient + 1n;
    }
  }
};

// percentage in basis points, e.g. 10% commission = applyBasisPoints(amount, 1000).
// negative amounts round the same way as positive ones, so a refund matches the original.
export const applyBasisPoints = (
  money: Money,
  basisPoints: number,
  mode: RoundingMode = "HALF_UP",
) => {
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > BASIS_POINTS_PER_UNIT) {
    throw new RangeError(`Basis points must be an integer in [0, 10000], got ${basisPoints}`);
  }
  const sign = money.amountPaise < 0 ? -1n : 1n;
  const amount = BigInt(Math.abs(money.amountPaise));
  const result = divideRounded(amount * BigInt(basisPoints), BigInt(BASIS_POINTS_PER_UNIT), mode);
  return createMoney(Number(sign * result), money.currency);
};

// splits `total` by `weights` so that the parts always add up to exactly `total`.
// first everyone gets the rounded-down share, then the leftover paise go one by one
// to the parts with the biggest remainder (earlier index wins a tie).
export const allocateProportionally = (total: Money, weights: number[]) => {
  if (weights.length === 0) throw new RangeError("At least one weight is required");
  if (total.amountPaise < 0) throw new RangeError("Only non-negative totals can be allocated");
  for (const weight of weights) {
    if (!Number.isSafeInteger(weight) || weight < 0) {
      throw new RangeError(`Weights must be non-negative safe integers, got ${weight}`);
    }
  }

  let weightSum = 0n;
  for (const weight of weights) weightSum += BigInt(weight);
  if (weightSum === 0n) throw new RangeError("Weights must not all be zero");

  const totalBig = BigInt(total.amountPaise);
  const shares = weights.map((weight, index) => {
    const exact = totalBig * BigInt(weight);
    return { index, floor: exact / weightSum, remainder: exact % weightSum };
  });

  let given = 0n;
  for (const share of shares) given += share.floor;
  const leftover = Number(totalBig - given);

  const sorted = [...shares].sort((a, b) => {
    if (a.remainder === b.remainder) return a.index - b.index;
    return a.remainder > b.remainder ? -1 : 1;
  });
  const getsExtra = new Set(sorted.slice(0, leftover).map((share) => share.index));

  return shares.map((share) =>
    createMoney(Number(share.floor + (getsExtra.has(share.index) ? 1n : 0n)), total.currency),
  );
};
