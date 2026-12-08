import { describe, expect, it } from "vitest";
import { hasPermission, TRANSFER_STATUSES } from "../../src/config/constants.js";
import { createRazorpayProvider } from "../../src/services/providers/razorpay.provider.js";
import {
  checkJournal,
  payoutFailedLines,
  payoutInitiatedLines,
  payoutProcessedLines,
  payoutReversedLines,
  type LedgerLine,
} from "../../src/utils/ledger.js";
import { compareRecords, type InternalRecord } from "../../src/utils/reconciliation.js";
import {
  batchStatus,
  localDate,
  planBatch,
  splitEarnings,
  TRANSFER_TRANSITIONS,
  transferStatusesThatCanBecome,
  type PayoutCandidate,
} from "../../src/utils/settlement.js";

const SELLER = "64b000000000000000000001";
const DAY = 86_400_000;
const NOW = new Date("2026-12-07T06:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

// net effect per account code, debit-positive
const net = (lines: LedgerLine[]) => {
  const out: Record<string, number> = {};
  for (const l of lines) {
    out[l.account] = (out[l.account] ?? 0) + (l.side === "DEBIT" ? l.amountPaise : -l.amountPaise);
  }
  return out;
};

describe("seller earnings split", () => {
  const base = { inTransitPaise: 0, onHold: false, now: NOW, holdDays: 7 };

  it("keeps orders inside the refund window pending and the rest available", () => {
    const split = splitEarnings({
      ...base,
      groups: [
        { orderId: "old", creditsPaise: 10_000, debitsPaise: 0, firstPostedAt: daysAgo(10) },
        { orderId: "new", creditsPaise: 4_000, debitsPaise: 0, firstPostedAt: daysAgo(2) },
      ],
    });
    expect(split).toEqual({
      balancePaise: 14_000,
      pendingPaise: 4_000,
      inTransitPaise: 0,
      heldPaise: 0,
      availablePaise: 10_000,
      deficitPaise: 0,
    });
  });

  it("does not offer money that is already in a payout", () => {
    const split = splitEarnings({
      ...base,
      inTransitPaise: 6_000,
      groups: [{ orderId: "a", creditsPaise: 10_000, debitsPaise: 0, firstPostedAt: daysAgo(30) }],
    });
    expect(split.availablePaise).toBe(4_000);
  });

  it("moves everything payable to held while payouts are on hold", () => {
    const split = splitEarnings({
      ...base,
      onHold: true,
      groups: [{ orderId: "a", creditsPaise: 10_000, debitsPaise: 0, firstPostedAt: daysAgo(30) }],
    });
    expect(split).toMatchObject({ heldPaise: 10_000, availablePaise: 0 });
  });

  it("shows a deficit when refunds after a payout took more than is owed", () => {
    // paid out 10 000 (payout line has no order), then the order was refunded
    const split = splitEarnings({
      ...base,
      groups: [
        { orderId: "a", creditsPaise: 10_000, debitsPaise: 10_000, firstPostedAt: daysAgo(30) },
        { orderId: null, creditsPaise: 0, debitsPaise: 10_000, firstPostedAt: daysAgo(20) },
      ],
    });
    expect(split).toMatchObject({ balancePaise: -10_000, availablePaise: 0, deficitPaise: 10_000 });
  });

  it("never counts adjustments without an order as pending", () => {
    const split = splitEarnings({
      ...base,
      groups: [{ orderId: null, creditsPaise: 2_500, debitsPaise: 0, firstPostedAt: daysAgo(0) }],
    });
    expect(split).toMatchObject({ pendingPaise: 0, availablePaise: 2_500 });
  });
});

describe("payout batch plan", () => {
  const ok: PayoutCandidate = {
    sellerId: SELLER,
    currency: "INR",
    approved: true,
    onHold: false,
    transferOpen: false,
    availablePaise: 60_000,
    rail: "SIMULATOR",
    accountId: null,
  };

  it("pays a seller with enough available", () => {
    expect(planBatch([ok], 50_000)).toEqual({
      transfers: [
        {
          sellerId: SELLER,
          currency: "INR",
          amountPaise: 60_000,
          rail: "SIMULATOR",
          accountId: null,
        },
      ],
      skipped: [],
    });
  });

  it("skips with the first reason that applies", () => {
    const cases: [Partial<PayoutCandidate>, string][] = [
      [{ approved: false, onHold: true }, "SELLER_NOT_APPROVED"],
      [{ onHold: true, transferOpen: true }, "ON_HOLD"],
      [{ transferOpen: true }, "PAYOUT_IN_PROGRESS"],
      [{ rail: null }, "RAIL_UNAVAILABLE"],
      [{ rail: "RAZORPAY_ROUTE", accountId: null }, "NO_PAYOUT_ACCOUNT"],
      [{ availablePaise: 0 }, "NOTHING_AVAILABLE"],
      [{ availablePaise: -500 }, "NOTHING_AVAILABLE"],
      [{ availablePaise: 49_999 }, "BELOW_MINIMUM"],
    ];
    for (const [change, reason] of cases) {
      const { transfers, skipped } = planBatch([{ ...ok, ...change }], 50_000);
      expect(transfers).toEqual([]);
      expect(skipped[0]?.reason).toBe(reason);
    }
  });

  it("sends the linked account only on route", () => {
    const route = planBatch([{ ...ok, rail: "RAZORPAY_ROUTE", accountId: "acc_ABCDEFGH12" }], 1);
    expect(route.transfers[0]?.accountId).toBe("acc_ABCDEFGH12");
    const sim = planBatch([{ ...ok, accountId: "acc_ABCDEFGH12" }], 1);
    expect(sim.transfers[0]?.accountId).toBeNull();
  });
});

describe("transfer state machine", () => {
  it("only moves forward, and final states stay final", () => {
    expect(TRANSFER_TRANSITIONS.FAILED).toEqual([]);
    expect(TRANSFER_TRANSITIONS.REVERSED).toEqual([]);
    expect(transferStatusesThatCanBecome("INITIATED")).toEqual(["CALCULATED"]);
    expect(transferStatusesThatCanBecome("FAILED")).toEqual(["CALCULATED", "INITIATED"]);
    expect(transferStatusesThatCanBecome("REVERSED")).toEqual(["PROCESSED", "SETTLED"]);
    // nothing goes back to CALCULATED
    expect(transferStatusesThatCanBecome("CALCULATED")).toEqual([]);
    for (const s of TRANSFER_STATUSES) expect(TRANSFER_TRANSITIONS[s]).not.toContain(s);
  });

  it("works out the batch status from its transfers", () => {
    expect(batchStatus(["SETTLED", "INITIATED"])).toBe("PROCESSING");
    expect(batchStatus(["SETTLED", "PROCESSED"])).toBe("PROCESSING");
    expect(batchStatus(["SETTLED", "SETTLED"])).toBe("COMPLETED");
    expect(batchStatus(["SETTLED", "FAILED"])).toBe("COMPLETED_WITH_FAILURES");
    expect(batchStatus(["REVERSED"])).toBe("COMPLETED_WITH_FAILURES");
    expect(batchStatus([])).toBe("COMPLETED");
  });

  it("names the batch day in the settlement time zone", () => {
    // 20:00 utc on the 6th is already the 7th in india
    expect(localDate(new Date("2026-12-06T20:00:00Z"), "Asia/Kolkata")).toBe("2026-12-07");
    expect(localDate(new Date("2026-12-06T20:00:00Z"), "UTC")).toBe("2026-12-06");
  });
});

describe("payout journals", () => {
  it("are balanced and move the seller payable only when the money moved", () => {
    const initiated = payoutInitiatedLines(50_000, SELLER);
    const processed = payoutProcessedLines(50_000, SELLER);
    const failed = payoutFailedLines(50_000, SELLER);
    const reversed = payoutReversedLines(50_000, SELLER);
    for (const lines of [initiated, processed, failed, reversed]) {
      expect(checkJournal(lines)).toEqual({ totalPaise: 50_000 });
    }
    expect(net(initiated).SELLER_PAYABLE).toBeUndefined();
    expect(net(processed).SELLER_PAYABLE).toBe(50_000);

    // sent then failed: nothing changed overall
    const failedPath = net([...initiated, ...failed]);
    expect(Object.values(failedPath).every((v) => v === 0)).toBe(true);

    // sent, processed, then reversed: we owe the seller again, money is back
    const reversedPath = net([...initiated, ...processed, ...reversed]);
    expect(Object.values(reversedPath).every((v) => v === 0)).toBe(true);

    // a finished payout: payable down, our clearing balance down by the same
    expect(net([...initiated, ...processed])).toEqual({
      SETTLEMENT_CLEARING: 0,
      PAYMENT_CLEARING: -50_000,
      SELLER_PAYABLE: 50_000,
    });
  });
});

describe("reconciliation comparison", () => {
  const options = { now: NOW, delayedAfterMs: DAY };
  const ours = (change: Partial<InternalRecord> = {}): InternalRecord => ({
    id: "p1",
    providerId: "pay_1",
    amountPaise: 10_000,
    currency: "INR",
    state: "DONE",
    since: daysAgo(0),
    journaled: true,
    ...change,
  });
  const theirs = {
    providerId: "pay_1",
    amountPaise: 10_000,
    currency: "INR",
    state: "DONE" as const,
  };

  it("finds nothing when both sides agree", () => {
    expect(compareRecords("PAYMENT", [ours()], [theirs], options)).toEqual([]);
  });

  it("finds missing records on either side", () => {
    expect(compareRecords("PAYMENT", [ours()], [], options)[0]?.issue).toBe("MISSING_PROVIDER");
    expect(compareRecords("PAYMENT", [], [theirs], options)[0]?.issue).toBe("MISSING_INTERNAL");
    expect(compareRecords("REFUND", [], [theirs], options)[0]?.issue).toBe("UNMATCHED_REFUND");
    expect(compareRecords("TRANSFER", [], [theirs], options)[0]?.issue).toBe("UNMATCHED_TRANSFER");
    // a failed record nobody has is not money
    expect(compareRecords("PAYMENT", [], [{ ...theirs, state: "FAILED" }], options)).toEqual([]);
  });

  it("finds amount, currency and status differences", () => {
    const amount = compareRecords(
      "PAYMENT",
      [ours()],
      [{ ...theirs, amountPaise: 9_999 }],
      options,
    );
    expect(amount.map((f) => f.issue)).toEqual(["AMOUNT_MISMATCH"]);
    const currency = compareRecords("PAYMENT", [ours()], [{ ...theirs, currency: "USD" }], options);
    expect(currency.map((f) => f.issue)).toEqual(["AMOUNT_MISMATCH"]);
    const status = compareRecords("PAYMENT", [ours()], [{ ...theirs, state: "FAILED" }], options);
    expect(status[0]).toMatchObject({
      issue: "STATUS_MISMATCH",
      internalState: "DONE",
      providerState: "FAILED",
    });
  });

  it("finds duplicates on our side and a second capture at the provider", () => {
    const twice = compareRecords("PAYMENT", [ours(), ours({ id: "p2" })], [theirs], options);
    expect(twice.map((f) => f.issue)).toEqual(["DUPLICATE"]);
    const second = compareRecords(
      "PAYMENT",
      [ours()],
      [theirs, { ...theirs, providerId: "pay_2", groupId: "p1" }],
      options,
    );
    expect(second.map((f) => [f.issue, f.providerId])).toEqual([["DUPLICATE", "pay_2"]]);
  });

  it("reports records stuck too long, and only then", () => {
    const fresh = ours({ state: "PENDING", providerId: null, since: daysAgo(0) });
    expect(compareRecords("TRANSFER", [fresh], [], options)).toEqual([]);
    const stuck = ours({ state: "PENDING", providerId: null, since: daysAgo(2) });
    expect(compareRecords("TRANSFER", [stuck], [], options)[0]?.issue).toBe("DELAYED");
    const both = compareRecords(
      "TRANSFER",
      [ours({ state: "PENDING", since: daysAgo(2) })],
      [{ ...theirs, state: "PENDING" }],
      options,
    );
    expect(both.map((f) => f.issue)).toEqual(["DELAYED"]);
  });

  it("checks fees only when asked, and money without a journal", () => {
    const fee = { ...theirs, feePaise: 236 };
    expect(compareRecords("PAYMENT", [ours({ feePaise: 236 })], [fee], options)).toEqual([]);
    const withFees = { ...options, checkFees: true };
    expect(compareRecords("PAYMENT", [ours({ feePaise: 236 })], [fee], withFees)).toEqual([]);
    const missing = compareRecords("PAYMENT", [ours({ feePaise: null })], [fee], withFees);
    expect(missing[0]).toMatchObject({ issue: "FEE_MISMATCH", providerFeePaise: 236 });
    expect(compareRecords("PAYMENT", [ours({ feePaise: 200 })], [fee], withFees)[0]?.detail).toBe(
      "Ledger fee 200, provider 236",
    );
    const unbooked = compareRecords("PAYMENT", [ours({ journaled: false })], [theirs], options);
    expect(unbooked.map((f) => f.issue)).toEqual(["MISSING_JOURNAL"]);
  });
});

describe("razorpay route adapter", () => {
  const calls: { url: string; method: string; body: unknown }[] = [];
  let reply: unknown = {};
  const provider = createRazorpayProvider({
    keyId: "rzp_test_key",
    keySecret: "test_secret",
    timeoutMs: 1_000,
    baseUrl: "https://razorpay.test/v1",
    fetchImpl: ((url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        body: init.body ? JSON.parse(init.body as string) : undefined,
      });
      return Promise.resolve(new Response(JSON.stringify(reply), { status: 200 }));
    }) as typeof fetch,
  });
  const transferBody = {
    id: "trf_1",
    recipient: "acc_ABCDEFGH12",
    amount: 50_000,
    currency: "INR",
    status: "processed",
    settlement_status: "settled",
    notes: { receipt: "t1", sellerId: SELLER },
    created_at: 1_765_000_000,
  };

  it("sends our transfer id in the notes and reads the answer", async () => {
    reply = transferBody;
    const transfer = await provider.createTransfer({
      accountId: "acc_ABCDEFGH12",
      amountPaise: 50_000,
      currency: "INR",
      receipt: "t1",
      notes: { sellerId: SELLER },
    });
    expect(calls.at(-1)).toEqual({
      url: "https://razorpay.test/v1/transfers",
      method: "POST",
      body: {
        account: "acc_ABCDEFGH12",
        amount: 50_000,
        currency: "INR",
        notes: { sellerId: SELLER, receipt: "t1" },
      },
    });
    expect(transfer).toEqual({
      id: "trf_1",
      accountId: "acc_ABCDEFGH12",
      amountPaise: 50_000,
      currency: "INR",
      status: "PROCESSED",
      settled: true,
      receipt: "t1",
      createdAt: new Date(1_765_000_000_000),
    });
  });

  it("maps route statuses and empty notes", async () => {
    for (const [status, expected] of [
      ["created", "PENDING"],
      ["pending", "PENDING"],
      ["failed", "FAILED"],
      ["reversed", "REVERSED"],
    ] as const) {
      reply = { ...transferBody, status, settlement_status: null, notes: [] };
      const t = await provider.fetchTransfer("trf_1");
      expect(t).toMatchObject({ status: expected, settled: false, receipt: null });
    }
    expect(calls.at(-1)?.url).toBe("https://razorpay.test/v1/transfers/trf_1");
  });

  it("lists transfers for a time window", async () => {
    reply = { items: [transferBody] };
    const from = new Date("2026-12-01T00:00:00Z");
    const to = new Date("2026-12-02T00:00:00Z");
    expect(await provider.listTransfers(from, to)).toHaveLength(1);
    expect(calls.at(-1)?.url).toBe(
      `https://razorpay.test/v1/transfers?from=${from.getTime() / 1000}&to=${to.getTime() / 1000}&count=100&skip=0`,
    );
  });
});

describe("settlement permissions", () => {
  it("lets admins run payouts and reconciliation, and sellers see their own", () => {
    expect(hasPermission("ADMIN", "settlements:manage")).toBe(true);
    expect(hasPermission("ADMIN", "reconciliation:manage")).toBe(true);
    expect(hasPermission("SUPER_ADMIN", "settlements:manage")).toBe(true);
    expect(hasPermission("SELLER", "settlements:read-own")).toBe(true);
    expect(hasPermission("SELLER", "settlements:manage")).toBe(false);
    expect(hasPermission("CUSTOMER", "settlements:read-own")).toBe(false);
    expect(hasPermission("CUSTOMER", "reconciliation:manage")).toBe(false);
  });
});
