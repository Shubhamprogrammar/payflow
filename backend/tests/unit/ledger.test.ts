import { describe, expect, it } from "vitest";
import { hasPermission, LEDGER_ACCOUNTS } from "../../src/config/constants.js";
import {
  accountBalance,
  captureLines,
  checkJournal,
  gatewayFeeLines,
  latePaymentLines,
  line,
  orderRefundLines,
  recoveryRefundLines,
  reverseLines,
  type LedgerLine,
} from "../../src/utils/ledger.js";
import { splitRefund } from "../../src/utils/refund-split.js";

const SELLER = "64b000000000000000000001";
const ORDER = "64c000000000000000000001";

const sides = (lines: LedgerLine[]) => {
  let debits = 0;
  let credits = 0;
  for (const l of lines) {
    if (l.side === "DEBIT") debits += l.amountPaise;
    else credits += l.amountPaise;
  }
  return { debits, credits };
};

// net effect per account code, debit-positive
const net = (lines: LedgerLine[]) => {
  const out: Record<string, number> = {};
  for (const l of lines) {
    out[l.account] = (out[l.account] ?? 0) + (l.side === "DEBIT" ? l.amountPaise : -l.amountPaise);
  }
  return out;
};

describe("journal rules", () => {
  const ok = [...line("PAYMENT_CLEARING", 1_000), ...line("TAX_LIABILITY", -1_000)];

  it("accepts a balanced journal and returns its total", () => {
    expect(checkJournal(ok)).toEqual({ totalPaise: 1_000 });
  });

  it("rejects a journal whose debits and credits differ", () => {
    const bad = [...line("PAYMENT_CLEARING", 1_000), ...line("TAX_LIABILITY", -999)];
    expect(() => checkJournal(bad)).toThrow(/does not balance/);
  });

  it("rejects one line, one-sided journals, and zero, negative or fractional amounts", () => {
    expect(() => checkJournal(line("PAYMENT_CLEARING", 5))).toThrow(/at least two/);
    expect(() =>
      checkJournal([...line("PAYMENT_CLEARING", 5), ...line("GATEWAY_FEES", 5)]),
    ).toThrow(/both debits and credits/);
    for (const amountPaise of [0, -5, 1.5, Number.NaN]) {
      expect(() => checkJournal([{ ...ok[0], amountPaise } as LedgerLine, ...ok.slice(1)])).toThrow(
        /positive whole paise/,
      );
    }
  });

  it("needs a seller on seller payable lines, and a known account", () => {
    expect(() =>
      checkJournal([...line("PLATFORM_ADJUSTMENTS", 500), ...line("SELLER_PAYABLE", -500)]),
    ).toThrow(/need a seller/);
    expect(() =>
      checkJournal([{ ...ok[0], account: "CASH" } as unknown as LedgerLine, ...ok.slice(1)]),
    ).toThrow(/Unknown ledger account/);
  });

  it("rejects too many lines and totals past the money limit", () => {
    const many = Array.from({ length: 26 }, () => [
      ...line("PAYMENT_CLEARING", 1),
      ...line("TAX_LIABILITY", -1),
    ]).flat();
    expect(() => checkJournal(many)).toThrow(/at most 50/);
    const huge = 10_000_000_000_000;
    expect(() =>
      checkJournal([
        ...line("PAYMENT_CLEARING", huge),
        ...line("PAYMENT_CLEARING", huge),
        ...line("TAX_LIABILITY", -huge),
        ...line("TAX_LIABILITY", -huge),
      ]),
    ).toThrow(/too large/);
  });

  it("turns a signed amount into a line on the right side, and 0 into none", () => {
    expect(line("GATEWAY_FEES", 7)).toEqual([
      { account: "GATEWAY_FEES", side: "DEBIT", amountPaise: 7, sellerId: null, orderId: null },
    ]);
    expect(line("SELLER_PAYABLE", -1, { sellerId: SELLER })[0]).toMatchObject({
      side: "CREDIT",
      amountPaise: 1,
      sellerId: SELLER,
    });
    expect(line("GATEWAY_FEES", 0)).toEqual([]);
  });

  it("reverses a journal by swapping every side, which cancels it", () => {
    const reversed = reverseLines(ok);
    expect(reversed.map((l) => l.side)).toEqual(["CREDIT", "DEBIT"]);
    expect(checkJournal(reversed)).toEqual({ totalPaise: 1_000 });
    expect(Object.values(net([...ok, ...reversed]))).toEqual([0, 0]);
  });

  it("reads balances on each account type's normal side", () => {
    expect(accountBalance("ASSET", 900, 100)).toBe(800);
    expect(accountBalance("EXPENSE", 50, 0)).toBe(50);
    expect(accountBalance("LIABILITY", 100, 900)).toBe(800);
    expect(accountBalance("REVENUE", 0, 70)).toBe(70);
    expect(LEDGER_ACCOUNTS.SELLER_PAYABLE).toMatchObject({ type: "LIABILITY", perSeller: true });
  });
});

describe("system journals", () => {
  // 1180.00 paid, 180.00 gst inside, 10% commission on the 1000.00 taxable value
  const order = {
    orderId: ORDER,
    sellerId: SELLER,
    totalPaise: 118_000,
    taxPaise: 18_000,
    commissionPaise: 10_000,
  };

  it("books a capture: clearing up, seller owed the net, commission and gst held", () => {
    const lines = captureLines([order]);
    expect(checkJournal(lines).totalPaise).toBe(118_000);
    expect(net(lines)).toEqual({
      PAYMENT_CLEARING: 118_000,
      SELLER_PAYABLE: -90_000,
      COMMISSION_REVENUE: -10_000,
      TAX_LIABILITY: -18_000,
    });
    // every line says whose order it was
    expect(lines.every((l) => l.sellerId === SELLER && l.orderId === ORDER)).toBe(true);
  });

  it("books a checkout of several stores in one balanced journal", () => {
    const other = {
      ...order,
      orderId: "64c000000000000000000002",
      sellerId: "64b0000000000000000000ff",
    };
    const lines = captureLines([order, { ...other, taxPaise: 0, commissionPaise: 0 }]);
    expect(sides(lines)).toEqual({ debits: 236_000, credits: 236_000 });
    // a store with no gst and no commission has no lines for them
    expect(lines.filter((l) => l.orderId === other.orderId).map((l) => l.account)).toEqual([
      "PAYMENT_CLEARING",
      "SELLER_PAYABLE",
    ]);
  });

  it("reverses a capture exactly when the order is refunded in parts", () => {
    let before = 0;
    const all: LedgerLine[] = [...captureLines([order])];
    for (const amountPaise of [33_333, 1, 84_666]) {
      const split = splitRefund(order, before, amountPaise);
      const lines = orderRefundLines({ ...order, amountPaise, ...split });
      expect(checkJournal(lines).totalPaise).toBe(amountPaise);
      all.push(...lines);
      before += amountPaise;
    }
    // fully refunded: every account is back to zero
    expect(Object.values(net(all)).every((v) => v === 0)).toBe(true);
  });

  it("refuses a refund split that does not add up", () => {
    expect(() =>
      orderRefundLines({
        ...order,
        amountPaise: 1_000,
        commissionReversalPaise: 100,
        taxReversalPaise: 100,
        sellerAdjustmentPaise: 700,
      }),
    ).toThrow(/does not add up/);
  });

  it("still balances when rounding leaves the seller's part at -1 paise", () => {
    // the seller's share of this order is 0, so two floors can overshoot by one
    const thin = { ...order, totalPaise: 10, taxPaise: 5, commissionPaise: 5 };
    let before = 0;
    const all: LedgerLine[] = [...captureLines([thin])];
    for (const amountPaise of [1, 1, 1, 7]) {
      const split = splitRefund(thin, before, amountPaise);
      const lines = orderRefundLines({ ...thin, amountPaise, ...split });
      expect(sides(lines).debits).toBe(sides(lines).credits);
      all.push(...lines);
      before += amountPaise;
    }
    expect(Object.values(net(all)).every((v) => v === 0)).toBe(true);
  });

  it("books fees as a platform expense and late money as owed back", () => {
    expect(net(gatewayFeeLines(2_360))).toEqual({ GATEWAY_FEES: 2_360, PAYMENT_CLEARING: -2_360 });
    const late = [...latePaymentLines(50_000), ...recoveryRefundLines(50_000)];
    expect(net(late)).toEqual({ PAYMENT_CLEARING: 0, REFUND_LIABILITY: 0 });
    expect(checkJournal(latePaymentLines(50_000)).totalPaise).toBe(50_000);
  });
});

describe("ledger permissions", () => {
  it("lets admins read, only super admins post, and sellers see their earnings", () => {
    expect(hasPermission("ADMIN", "ledger:read")).toBe(true);
    expect(hasPermission("ADMIN", "ledger:adjust")).toBe(false);
    expect(hasPermission("SUPER_ADMIN", "ledger:adjust")).toBe(true);
    expect(hasPermission("SELLER", "earnings:read-own")).toBe(true);
    expect(hasPermission("SELLER", "ledger:read")).toBe(false);
    expect(hasPermission("CUSTOMER", "earnings:read-own")).toBe(false);
  });
});
