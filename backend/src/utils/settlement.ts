import type { CurrencyCode, PayoutRail, TransferStatus } from "../config/constants.js";

// pure settlement rules: what a seller can be paid, who goes in a batch, and
// which transfer status moves are allowed. no database here, so it is unit tested.

const DAY_MS = 86_400_000;

// a seller's SELLER_PAYABLE lines summed per order (orderId null = lines not
// about one order: adjustments, payouts)
export interface PayableGroup {
  orderId: string | null;
  creditsPaise: number;
  debitsPaise: number;
  // when the order was first booked (its capture)
  firstPostedAt: Date;
}

export interface EarningsInput {
  groups: readonly PayableGroup[];
  // transfers worked out or sent but not yet processed (still owed in the ledger)
  inTransitPaise: number;
  // an admin stopped this seller's payouts
  onHold: boolean;
  now: Date;
  // earnings stay pending while a customer can still ask for a refund
  holdDays: number;
}

// splits what we owe a seller (the ledger balance) into:
// pending    orders still inside the refund window
// inTransit  already in a payout that has not been processed
// held       payable, but an admin hold stops payouts
// available  can be paid in the next batch
// deficit    the seller owes us (refunds after a payout); taken from later earnings
export const splitEarnings = (input: EarningsInput) => {
  const releaseBefore = input.now.getTime() - input.holdDays * DAY_MS;
  let balance = 0;
  let pending = 0;
  for (const g of input.groups) {
    const net = g.creditsPaise - g.debitsPaise;
    balance += net;
    if (g.orderId && g.firstPostedAt.getTime() > releaseBefore) pending += net;
  }
  const payable = balance - pending - input.inTransitPaise;
  const free = Math.max(payable, 0);
  return {
    balancePaise: balance,
    pendingPaise: pending,
    inTransitPaise: input.inTransitPaise,
    heldPaise: input.onHold ? free : 0,
    availablePaise: input.onHold ? 0 : free,
    deficitPaise: Math.max(-payable, 0),
  };
};

export type SkipReason =
  | "SELLER_NOT_APPROVED"
  | "ON_HOLD"
  | "PAYOUT_IN_PROGRESS"
  | "NO_PAYOUT_ACCOUNT"
  | "RAIL_UNAVAILABLE"
  | "NOTHING_AVAILABLE"
  | "BELOW_MINIMUM";

export interface PayoutCandidate {
  sellerId: string;
  currency: CurrencyCode;
  approved: boolean;
  onHold: boolean;
  // a transfer for this seller and currency is not finished yet
  transferOpen: boolean;
  availablePaise: number;
  // the rail for this currency, or null when no rail can pay it
  rail: PayoutRail | null;
  // the seller's linked account, needed by RAZORPAY_ROUTE
  accountId: string | null;
}

// who gets paid in a batch, and why the others are skipped (shown to admins)
export const planBatch = (candidates: readonly PayoutCandidate[], minPayoutPaise: number) => {
  const transfers: {
    sellerId: string;
    currency: CurrencyCode;
    amountPaise: number;
    rail: PayoutRail;
    accountId: string | null;
  }[] = [];
  const skipped: {
    sellerId: string;
    currency: CurrencyCode;
    reason: SkipReason;
    availablePaise: number;
  }[] = [];
  for (const c of candidates) {
    let reason: SkipReason | null = null;
    if (!c.approved) reason = "SELLER_NOT_APPROVED";
    else if (c.onHold) reason = "ON_HOLD";
    else if (c.transferOpen) reason = "PAYOUT_IN_PROGRESS";
    else if (!c.rail) reason = "RAIL_UNAVAILABLE";
    else if (c.rail === "RAZORPAY_ROUTE" && !c.accountId) reason = "NO_PAYOUT_ACCOUNT";
    else if (c.availablePaise <= 0) reason = "NOTHING_AVAILABLE";
    else if (c.availablePaise < minPayoutPaise) reason = "BELOW_MINIMUM";

    if (reason || !c.rail) {
      skipped.push({
        sellerId: c.sellerId,
        currency: c.currency,
        reason: reason ?? "RAIL_UNAVAILABLE",
        availablePaise: c.availablePaise,
      });
    } else {
      transfers.push({
        sellerId: c.sellerId,
        currency: c.currency,
        amountPaise: c.availablePaise,
        rail: c.rail,
        accountId: c.rail === "RAZORPAY_ROUTE" ? c.accountId : null,
      });
    }
  }
  return { transfers, skipped };
};

// the allowed moves. PROCESSED -> REVERSED and SETTLED -> REVERSED: route can
// pull a transfer back from the linked account.
export const TRANSFER_TRANSITIONS: Record<TransferStatus, readonly TransferStatus[]> = {
  // FAILED from CALCULATED: cancelled by an admin before it was sent
  CALCULATED: ["INITIATED", "FAILED"],
  INITIATED: ["PROCESSED", "FAILED"],
  PROCESSED: ["SETTLED", "REVERSED"],
  SETTLED: ["REVERSED"],
  FAILED: [],
  REVERSED: [],
};

export const transferStatusesThatCanBecome = (to: TransferStatus) =>
  (Object.keys(TRANSFER_TRANSITIONS) as TransferStatus[]).filter((from) =>
    TRANSFER_TRANSITIONS[from].includes(to),
  );

// the transfer is not finished: no other payout for this seller may start
export const OPEN_TRANSFER_STATUSES: readonly TransferStatus[] = ["CALCULATED", "INITIATED"];
const FINAL: readonly TransferStatus[] = ["SETTLED", "FAILED", "REVERSED"];

export const batchStatus = (statuses: readonly TransferStatus[]) => {
  if (!statuses.every((s) => FINAL.includes(s))) return "PROCESSING" as const;
  return statuses.some((s) => s !== "SETTLED")
    ? ("COMPLETED_WITH_FAILURES" as const)
    : ("COMPLETED" as const);
};

// "2026-12-07" as the calendar date in the given time zone: one scheduled batch per day
export const localDate = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
