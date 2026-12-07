import {
  LEDGER_ACCOUNTS,
  LEDGER_LIMITS,
  MAX_AMOUNT_MINOR,
  type LedgerAccountCode,
  type LedgerAccountType,
  type LedgerSide,
} from "../config/constants.js";
import { badRequest } from "./errors.js";

// pure double-entry rules: no database here, so every rule is unit tested.
// a journal is a list of lines; debits must equal credits.

export interface LedgerLine {
  account: LedgerAccountCode;
  side: LedgerSide;
  amountPaise: number;
  // picks the account for per-seller accounts (SELLER_PAYABLE); on the other
  // lines it only tags whose order this was, for reports
  sellerId: string | null;
  orderId: string | null;
}

interface Tags {
  sellerId?: string | null;
  orderId?: string | null;
}

// one line from a signed amount: positive = debit, negative = credit, 0 = no line.
// a split can come out -1 paise on one side (cumulative rounding), and that is
// simply a line on the other side.
export const line = (
  account: LedgerAccountCode,
  signedPaise: number,
  tags: Tags = {},
): LedgerLine[] => {
  if (signedPaise === 0) return [];
  return [
    {
      account,
      side: signedPaise > 0 ? "DEBIT" : "CREDIT",
      amountPaise: Math.abs(signedPaise),
      sellerId: tags.sellerId ?? null,
      orderId: tags.orderId ?? null,
    },
  ];
};

// a broken rule is a 400 for a manual journal, and a bug for a system one
const ruleError = (message: string) => badRequest(message);

// throws unless the lines form a valid journal; returns the total of each side
export const checkJournal = (lines: readonly LedgerLine[]) => {
  if (lines.length < 2) throw ruleError("A journal needs at least two lines");
  if (lines.length > LEDGER_LIMITS.LINES_PER_JOURNAL) {
    throw ruleError(`A journal can have at most ${LEDGER_LIMITS.LINES_PER_JOURNAL} lines`);
  }
  let debits = 0n;
  let credits = 0n;
  for (const l of lines) {
    if (!(l.account in LEDGER_ACCOUNTS)) {
      throw ruleError("Unknown ledger account");
    }
    if (!Number.isSafeInteger(l.amountPaise) || l.amountPaise <= 0) {
      throw ruleError("Line amounts must be positive whole paise");
    }
    if (l.amountPaise > MAX_AMOUNT_MINOR) throw ruleError("Line amount is too large");
    if (LEDGER_ACCOUNTS[l.account].perSeller && !l.sellerId) {
      throw ruleError(`${l.account} lines need a seller`);
    }
    if (l.side === "DEBIT") debits += BigInt(l.amountPaise);
    else credits += BigInt(l.amountPaise);
  }
  if (debits === 0n || credits === 0n) {
    throw ruleError("A journal needs both debits and credits");
  }
  if (debits !== credits) {
    throw ruleError(`Journal does not balance: debits ${debits} vs credits ${credits}`);
  }
  if (debits > BigInt(MAX_AMOUNT_MINOR)) throw ruleError("Journal total is too large");
  return { totalPaise: Number(debits) };
};

// a correction never edits a journal: it posts the same lines on the other side
export const reverseLines = (lines: readonly LedgerLine[]): LedgerLine[] =>
  lines.map((l) => ({ ...l, side: l.side === "DEBIT" ? "CREDIT" : "DEBIT" }));

// ASSET and EXPENSE grow with debits; LIABILITY and REVENUE with credits
export const normalSide = (type: LedgerAccountType): LedgerSide =>
  type === "ASSET" || type === "EXPENSE" ? "DEBIT" : "CREDIT";

// balance on the account's normal side (a seller payable of 900 = we owe 900)
export const accountBalance = (type: LedgerAccountType, debits: number, credits: number) =>
  normalSide(type) === "DEBIT" ? debits - credits : credits - debits;

// ---------- journals the system posts ----------

export interface CapturedOrder {
  orderId: string;
  sellerId: string;
  totalPaise: number;
  taxPaise: number;
  commissionPaise: number;
}

// the customer paid: the provider holds the money; we owe the seller their part,
// keep the commission, and hold the gst for the government
export const captureLines = (orders: readonly CapturedOrder[]) =>
  orders.flatMap((o) => {
    const tags = { orderId: o.orderId, sellerId: o.sellerId };
    return [
      ...line("PAYMENT_CLEARING", o.totalPaise, tags),
      ...line("SELLER_PAYABLE", -(o.totalPaise - o.taxPaise - o.commissionPaise), tags),
      ...line("COMMISSION_REVENUE", -o.commissionPaise, tags),
      ...line("TAX_LIABILITY", -o.taxPaise, tags),
    ];
  });

export interface RefundedOrder {
  orderId: string;
  sellerId: string;
  amountPaise: number;
  commissionReversalPaise: number;
  taxReversalPaise: number;
  sellerAdjustmentPaise: number;
}

// money back to the customer: each party gives back its share of the order
export const orderRefundLines = (r: RefundedOrder) => {
  if (r.commissionReversalPaise + r.taxReversalPaise + r.sellerAdjustmentPaise !== r.amountPaise) {
    throw ruleError("Refund split does not add up to the refund");
  }
  const tags = { orderId: r.orderId, sellerId: r.sellerId };
  return [
    ...line("SELLER_PAYABLE", r.sellerAdjustmentPaise, tags),
    ...line("COMMISSION_REVENUE", r.commissionReversalPaise, tags),
    ...line("TAX_LIABILITY", r.taxReversalPaise, tags),
    ...line("PAYMENT_CLEARING", -r.amountPaise, tags),
  ];
};

// the provider kept its fee out of the captured money; the platform bears it
export const gatewayFeeLines = (feePaise: number) => [
  ...line("GATEWAY_FEES", feePaise),
  ...line("PAYMENT_CLEARING", -feePaise),
];

// captured money we could not honour (closed checkout, abandoned order): it is
// held for the customer until the recovery refund sends it back
export const latePaymentLines = (amountPaise: number) => [
  ...line("PAYMENT_CLEARING", amountPaise),
  ...line("REFUND_LIABILITY", -amountPaise),
];

export const recoveryRefundLines = (amountPaise: number) => [
  ...line("REFUND_LIABILITY", amountPaise),
  ...line("PAYMENT_CLEARING", -amountPaise),
];

// ---------- payouts (phase 9) ----------
// the seller payable goes down only once the rail says the money moved; until
// then it sits in settlement clearing, so a payout never counts as paid early.

// sent to the rail: the money is committed out of our provider balance
export const payoutInitiatedLines = (amountPaise: number, sellerId: string) => [
  ...line("SETTLEMENT_CLEARING", amountPaise, { sellerId }),
  ...line("PAYMENT_CLEARING", -amountPaise, { sellerId }),
];

// in the seller's account: we no longer owe it
export const payoutProcessedLines = (amountPaise: number, sellerId: string) => [
  ...line("SELLER_PAYABLE", amountPaise, { sellerId }),
  ...line("SETTLEMENT_CLEARING", -amountPaise, { sellerId }),
];

// never moved: back to our balance, still owed to the seller
export const payoutFailedLines = (amountPaise: number, sellerId: string) => [
  ...line("PAYMENT_CLEARING", amountPaise, { sellerId }),
  ...line("SETTLEMENT_CLEARING", -amountPaise, { sellerId }),
];

// moved, then came back: we owe the seller again
export const payoutReversedLines = (amountPaise: number, sellerId: string) => [
  ...line("PAYMENT_CLEARING", amountPaise, { sellerId }),
  ...line("SELLER_PAYABLE", -amountPaise, { sellerId }),
];
