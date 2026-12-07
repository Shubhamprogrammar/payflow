// checkout maths: discounts, gst, shipping and commission for one seller order.
// pure functions only (no database), every amount is whole paise.
//
// rules:
// - listed prices INCLUDE gst (like an indian mrp). we split each line into
//   taxable value + tax for invoices and the ledger; the buyer pays the price.
// - a coupon only applies to the items of its own store, never to shipping.
// - commission is a percentage of the taxable value after discount (no tax on
//   tax, and the platform does not earn on money the seller never received).
import { BASIS_POINTS_PER_UNIT, type CouponKind, type CurrencyCode } from "../config/constants.js";
import {
  allocateProportionally,
  applyBasisPoints,
  createMoney,
  divideRounded,
  multiplyMoney,
  subtractMoney,
  sumMoney,
} from "./money.js";

export interface PricingLine {
  unitPricePaise: number;
  quantity: number;
  taxRateBps: number;
  commissionBps: number;
  // flat shipping charge for this line (physical products only)
  shippingPaise: number;
}

export interface PricingCoupon {
  code: string;
  kind: CouponKind;
  // PERCENT coupons
  percentBps: number | null;
  maxDiscountPaise: number | null;
  // FLAT coupons
  amountPaise: number | null;
  minOrderPaise: number;
}

export interface PricedLine {
  grossPaise: number;
  discountPaise: number;
  // what the buyer pays for the line: gross - discount (gst included)
  netPaise: number;
  taxablePaise: number;
  taxPaise: number;
  commissionPaise: number;
}

export interface OrderTotals {
  itemsSubtotalPaise: number;
  discountPaise: number;
  shippingPaise: number;
  // what the buyer pays: items - discount + shipping
  totalPaise: number;
  taxPaise: number;
  commissionPaise: number;
  // what the seller is owed: total - gst - commission. the platform holds the
  // gst for the government and bears the gateway fee (phase 8 ledger)
  sellerNetPaise: number;
}

// gst inside a tax-inclusive amount. taxable = amount * 10000 / (10000 + rate),
// rounded to the nearest paisa; tax is the rest, so taxable + tax = amount exactly.
export const splitInclusiveTax = (amountPaise: number, taxRateBps: number) => {
  if (taxRateBps === 0 || amountPaise === 0) return { taxablePaise: amountPaise, taxPaise: 0 };
  const taxable = Number(
    divideRounded(
      BigInt(amountPaise) * BigInt(BASIS_POINTS_PER_UNIT),
      BigInt(BASIS_POINTS_PER_UNIT + taxRateBps),
      "HALF_UP",
    ),
  );
  return { taxablePaise: taxable, taxPaise: amountPaise - taxable };
};

// the discount a coupon gives on `subtotalPaise`, or why it cannot be used
export const couponDiscount = (
  coupon: PricingCoupon,
  subtotalPaise: number,
  currency: CurrencyCode,
): { discountPaise: number } | { problem: string } => {
  if (subtotalPaise < coupon.minOrderPaise) {
    return { problem: `${coupon.code} needs a minimum order of ${coupon.minOrderPaise} paise` };
  }
  const subtotal = createMoney(subtotalPaise, currency);
  let discount =
    coupon.kind === "PERCENT"
      ? // round down: a coupon never gives more than it promises
        applyBasisPoints(subtotal, coupon.percentBps ?? 0, "DOWN").amountPaise
      : (coupon.amountPaise ?? 0);
  if (coupon.maxDiscountPaise !== null) discount = Math.min(discount, coupon.maxDiscountPaise);
  // never below zero
  return { discountPaise: Math.min(discount, subtotalPaise) };
};

// prices one seller order. `discountPaise` (from couponDiscount) is shared across
// the lines in proportion to their value, so per-line refunds stay exact later.
export const priceOrder = (lines: PricingLine[], discountPaise: number, currency: CurrencyCode) => {
  if (lines.length === 0) throw new RangeError("An order needs at least one line");

  const gross = lines.map((line) =>
    multiplyMoney(createMoney(line.unitPricePaise, currency), line.quantity),
  );
  const itemsSubtotal = sumMoney(gross, currency);
  if (discountPaise < 0 || discountPaise > itemsSubtotal.amountPaise) {
    throw new RangeError("Discount must be between 0 and the items subtotal");
  }

  const discounts =
    itemsSubtotal.amountPaise === 0
      ? gross.map(() => createMoney(0, currency))
      : allocateProportionally(
          createMoney(discountPaise, currency),
          gross.map((g) => g.amountPaise),
        );

  const priced: PricedLine[] = lines.map((line, index) => {
    const lineGross = gross[index] ?? createMoney(0, currency);
    const lineDiscount = discounts[index] ?? createMoney(0, currency);
    const net = subtractMoney(lineGross, lineDiscount);
    const { taxablePaise, taxPaise } = splitInclusiveTax(net.amountPaise, line.taxRateBps);
    const commission = applyBasisPoints(createMoney(taxablePaise, currency), line.commissionBps);
    return {
      grossPaise: lineGross.amountPaise,
      discountPaise: lineDiscount.amountPaise,
      netPaise: net.amountPaise,
      taxablePaise,
      taxPaise,
      commissionPaise: commission.amountPaise,
    };
  });

  const sum = (pick: (line: PricedLine) => number) =>
    sumMoney(
      priced.map((line) => createMoney(pick(line), currency)),
      currency,
    ).amountPaise;
  const shippingPaise = sumMoney(
    lines.map((line) => createMoney(line.shippingPaise, currency)),
    currency,
  ).amountPaise;

  const netItems = sum((line) => line.netPaise);
  const commissionPaise = sum((line) => line.commissionPaise);
  const taxPaise = sum((line) => line.taxPaise);
  const totalPaise = netItems + shippingPaise;

  const totals: OrderTotals = {
    itemsSubtotalPaise: itemsSubtotal.amountPaise,
    discountPaise,
    shippingPaise,
    totalPaise,
    taxPaise,
    commissionPaise,
    sellerNetPaise: totalPaise - taxPaise - commissionPaise,
  };
  return { lines: priced, totals };
};

// adds up the totals of every seller order in one checkout
export const sumOrderTotals = (orders: OrderTotals[], currency: CurrencyCode): OrderTotals => {
  const add = (pick: (t: OrderTotals) => number) =>
    sumMoney(
      orders.map((t) => createMoney(pick(t), currency)),
      currency,
    ).amountPaise;
  return {
    itemsSubtotalPaise: add((t) => t.itemsSubtotalPaise),
    discountPaise: add((t) => t.discountPaise),
    shippingPaise: add((t) => t.shippingPaise),
    totalPaise: add((t) => t.totalPaise),
    taxPaise: add((t) => t.taxPaise),
    commissionPaise: add((t) => t.commissionPaise),
    sellerNetPaise: add((t) => t.sellerNetPaise),
  };
};

export interface CommissionRuleInput {
  scope: "GLOBAL" | "CATEGORY" | "SELLER";
  category: string | null;
  sellerId: string | null;
  rateBps: number;
}

// most specific rule wins: this seller > this category > global > the default
export const resolveCommissionBps = (
  rules: CommissionRuleInput[],
  target: { sellerId: string; category: string },
  defaultBps: number,
) =>
  rules.find((r) => r.scope === "SELLER" && r.sellerId === target.sellerId)?.rateBps ??
  rules.find((r) => r.scope === "CATEGORY" && r.category === target.category)?.rateBps ??
  rules.find((r) => r.scope === "GLOBAL")?.rateBps ??
  defaultBps;
