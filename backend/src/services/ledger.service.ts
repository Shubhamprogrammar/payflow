import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import {
  JOURNAL_KINDS,
  LEDGER_ACCOUNT_CODES,
  LEDGER_ACCOUNTS,
  LEDGER_LIMITS,
  LEDGER_SIDES,
  type CurrencyCode,
  type JournalKind,
  type LedgerAccountCode,
  type LedgerAccountType,
  type LedgerSide,
} from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import { LedgerAccount } from "../models/ledger-account.model.js";
import { LedgerEntry, type LedgerEntryRow } from "../models/ledger-entry.model.js";
import { LedgerJournal, type LedgerJournalRow } from "../models/ledger-journal.model.js";
import { Order } from "../models/order.model.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { Refund } from "../models/refund.model.js";
import { SellerBalance } from "../models/seller-balance.model.js";
import { Seller } from "../models/seller.model.js";
import { conflict, forbidden, isDuplicateKeyError, notFound } from "../utils/errors.js";
import {
  accountBalance,
  captureLines,
  checkJournal,
  gatewayFeeLines,
  latePaymentLines,
  orderRefundLines,
  recoveryRefundLines,
  reverseLines,
  type LedgerLine,
} from "../utils/ledger.js";
import {
  amountPaiseSchema,
  currencySchema,
  objectIdSchema,
  paginationQuerySchema,
} from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";

// the double-entry ledger. the system posts journals from outbox events (see
// publishOutbox), never directly from a payment or refund: the event is in the
// same transaction as the change, so nothing is lost, and the journal key makes
// a second delivery a no-op. a super admin can post adjustments and reversals.

export interface JournalDraft {
  key: string;
  kind: JournalKind;
  currency: CurrencyCode;
  description: string;
  sourceType: string;
  sourceId: string;
  lines: LedgerLine[];
  eventId?: mongoose.Types.ObjectId | null;
  reversalOf?: mongoose.Types.ObjectId | null;
  postedBy?: string | null;
  reason?: string | null;
}

interface AccountRef {
  id: mongoose.Types.ObjectId;
  type: LedgerAccountType;
}

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

// the account a line goes to: per-seller accounts are picked by the seller
const accountKey = (code: LedgerAccountCode, sellerId: string | null) =>
  LEDGER_ACCOUNTS[code].perSeller ? `${code}:${sellerId ?? ""}` : code;

// ---------- accounts ----------

// finds or opens the accounts the drafts need. done before the transaction: an
// account (and an empty seller balance) is harmless if the posting then fails,
// and creating them inside would make concurrent first postings collide.
const ensureAccounts = async (drafts: readonly JournalDraft[]) => {
  const refs = new Map<string, AccountRef>();
  for (const draft of drafts) {
    for (const l of draft.lines) {
      const key = `${draft.currency}:${accountKey(l.account, l.sellerId)}`;
      if (refs.has(key)) continue;
      const sellerId = LEDGER_ACCOUNTS[l.account].perSeller ? l.sellerId : null;
      const where = { code: l.account, currency: draft.currency, sellerId };
      let account = await LedgerAccount.findOne(where);
      if (!account) {
        try {
          account = await LedgerAccount.create({
            ...where,
            type: LEDGER_ACCOUNTS[l.account].type,
            name: LEDGER_ACCOUNTS[l.account].name,
          });
        } catch (error) {
          // someone opened it at the same moment
          if (!isDuplicateKeyError(error)) throw error;
          account = await LedgerAccount.findOne(where);
        }
      }
      if (!account) throw new Error(`ledger account ${key} could not be opened`);
      if (sellerId) await ensureSellerBalance(sellerId, draft.currency);
      refs.set(key, { id: account._id, type: account.type });
    }
  }
  return refs;
};

const ensureSellerBalance = async (sellerId: string, currency: CurrencyCode) => {
  try {
    await SellerBalance.updateOne(
      { sellerId, currency },
      { $setOnInsert: { balancePaise: 0, creditsPaise: 0, debitsPaise: 0, entryCount: 0 } },
      { upsert: true },
    );
  } catch (error) {
    // two upserts raced; the other one created it
    if (!isDuplicateKeyError(error)) throw error;
  }
};

// ---------- posting ----------

// writes one balanced journal and its entries, and moves the seller balances,
// inside the caller's transaction. a journal with the same key already posted
// is returned as it is: posting is idempotent.
const postJournal = async (
  draft: JournalDraft,
  accounts: ReadonlyMap<string, AccountRef>,
  session: ClientSession,
) => {
  const { totalPaise } = checkJournal(draft.lines);
  const existing = await LedgerJournal.findOne({ key: draft.key }, null, { session });
  if (existing) return { journal: existing, created: false };

  const postedAt = new Date();
  const [journal] = await LedgerJournal.create(
    [
      {
        key: draft.key,
        kind: draft.kind,
        currency: draft.currency,
        totalPaise,
        lineCount: draft.lines.length,
        description: draft.description,
        sourceType: draft.sourceType,
        sourceId: draft.sourceId,
        eventId: draft.eventId ?? null,
        reversalOf: draft.reversalOf ?? null,
        postedBy: draft.postedBy ?? null,
        reason: draft.reason ?? null,
        postedAt,
      },
    ],
    { session },
  );
  if (!journal) throw new Error("journal was not created");

  const entries = draft.lines.map((l) => {
    const account = accounts.get(`${draft.currency}:${accountKey(l.account, l.sellerId)}`);
    if (!account) throw new Error(`no ledger account for ${l.account}`);
    return {
      journalId: journal._id,
      accountId: account.id,
      accountCode: l.account,
      accountType: account.type,
      kind: draft.kind,
      currency: draft.currency,
      side: l.side,
      amountPaise: l.amountPaise,
      sellerId: l.sellerId,
      orderId: l.orderId,
      postedAt,
    };
  });
  await LedgerEntry.insertMany(entries, { session });

  // the seller balance read model moves with the entries, in the same transaction
  for (const l of draft.lines) {
    if (!LEDGER_ACCOUNTS[l.account].perSeller) continue;
    const credit = l.side === "CREDIT" ? l.amountPaise : 0;
    const debit = l.side === "DEBIT" ? l.amountPaise : 0;
    await SellerBalance.updateOne(
      { sellerId: l.sellerId, currency: draft.currency },
      {
        $inc: {
          balancePaise: credit - debit,
          creditsPaise: credit,
          debitsPaise: debit,
          entryCount: 1,
        },
        $set: { lastPostedAt: postedAt },
      },
      { session },
    );
  }
  return { journal, created: true };
};

// opens the accounts, then posts every draft (and anything else `also` writes)
// in one transaction. a duplicate key means another worker posted the same
// journal at the same moment: one more run finds it and changes nothing.
type Posted = Awaited<ReturnType<typeof postJournal>>;

const postAll = async (
  drafts: readonly JournalDraft[],
  also?: (session: ClientSession, posted: Posted[]) => Promise<void>,
) => {
  const accounts = await ensureAccounts(drafts);
  const run = () =>
    runInTransaction(async (session) => {
      const posted: Posted[] = [];
      for (const draft of drafts) posted.push(await postJournal(draft, accounts, session));
      if (also) await also(session, posted);
      return posted;
    });
  try {
    return await run();
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    return run();
  }
};

// for other services that book money they move themselves (payouts): the
// journals commit together with their own writes in `also`; throwing from
// `also` rolls everything back
export const bookJournals = postAll;

// a fee the provider did not report at capture, found in its settlement report
// by reconciliation. same key as the capture-time fee, so it is booked once.
export const bookMissingFee = async (
  providerPaymentId: string,
  currency: CurrencyCode,
  feePaise: number,
) => {
  const [posted] = await postAll([
    {
      key: `GATEWAY_FEE:${providerPaymentId}`,
      kind: "GATEWAY_FEE",
      currency,
      description: `Gateway fee on ${providerPaymentId} (settlement report)`,
      sourceType: "ProviderPayment",
      sourceId: providerPaymentId,
      lines: gatewayFeeLines(feePaise),
    },
  ]);
  return posted;
};

// ---------- outbox events -> journals ----------

interface OutboxRow {
  _id: mongoose.Types.ObjectId;
  type: string;
  aggregateId: string;
  payload?: unknown;
}

const capturedPayloadSchema = z.object({
  orderIds: z.array(objectIdSchema).min(1),
  providerPaymentId: z.string().min(1),
  amountPaise: amountPaiseSchema,
  currency: currencySchema,
  feePaise: amountPaiseSchema.nullable().optional(),
});

const lateMoneyPayloadSchema = z.object({
  providerPaymentId: z.string().min(1),
  amountPaise: amountPaiseSchema,
  currency: currencySchema,
  feePaise: amountPaiseSchema.nullable().optional(),
});

const feeDraft = (
  event: OutboxRow,
  providerPaymentId: string,
  currency: CurrencyCode,
  feePaise: number | null | undefined,
): JournalDraft[] =>
  feePaise
    ? [
        {
          key: `GATEWAY_FEE:${providerPaymentId}`,
          kind: "GATEWAY_FEE",
          currency,
          description: `Gateway fee on ${providerPaymentId}`,
          sourceType: "ProviderPayment",
          sourceId: providerPaymentId,
          eventId: event._id,
          lines: gatewayFeeLines(feePaise),
        },
      ]
    : [];

// what each event means in the books. events with no money effect give [].
// it reads the source records (their money fields are immutable) to build the
// lines, rather than trusting amounts copied into the event.
const draftsFor = async (event: OutboxRow): Promise<JournalDraft[]> => {
  switch (event.type) {
    case "payment.captured": {
      const p = capturedPayloadSchema.parse(event.payload);
      const orders = await Order.find({ _id: mongoose.trusted({ $in: p.orderIds }) }).lean();
      if (orders.length !== p.orderIds.length) throw new Error("captured orders are missing");
      const paid = orders.reduce((sum, o) => sum + o.totals.totalPaise, 0);
      if (paid !== p.amountPaise || orders.some((o) => o.currency !== p.currency)) {
        throw new Error("captured amount does not match its orders");
      }
      return [
        {
          key: `CAPTURE:${event.aggregateId}`,
          kind: "CAPTURE",
          currency: p.currency,
          description: `Payment captured for ${orders.map((o) => o.orderNumber).join(", ")}`,
          sourceType: "Payment",
          sourceId: event.aggregateId,
          eventId: event._id,
          lines: captureLines(
            orders.map((o) => ({
              orderId: o._id.toString(),
              sellerId: o.sellerId.toString(),
              totalPaise: o.totals.totalPaise,
              taxPaise: o.totals.taxPaise,
              commissionPaise: o.totals.commissionPaise,
            })),
          ),
        },
        ...feeDraft(event, p.providerPaymentId, p.currency, p.feePaise),
      ];
    }
    case "payment.refund_required": {
      const p = lateMoneyPayloadSchema.parse(event.payload);
      return [
        {
          key: `LATE_PAYMENT:${p.providerPaymentId}`,
          kind: "LATE_PAYMENT",
          currency: p.currency,
          description: `Captured payment ${p.providerPaymentId} owed back to the customer`,
          sourceType: "ProviderPayment",
          sourceId: p.providerPaymentId,
          eventId: event._id,
          lines: latePaymentLines(p.amountPaise),
        },
        ...feeDraft(event, p.providerPaymentId, p.currency, p.feePaise),
      ];
    }
    case "refund.succeeded": {
      const refund = await Refund.findById(event.aggregateId).lean();
      if (refund?.status !== "SUCCEEDED") throw new Error("succeeded refund is missing");
      const base = {
        currency: refund.currency,
        sourceType: "Refund",
        sourceId: refund._id.toString(),
        eventId: event._id,
      };
      if (refund.kind === "RECOVERY") {
        return [
          {
            ...base,
            key: `RECOVERY_REFUND:${base.sourceId}`,
            kind: "RECOVERY_REFUND",
            description: `Recovery refund of ${refund.providerPaymentId}`,
            lines: recoveryRefundLines(refund.amountPaise),
          },
        ];
      }
      if (!refund.orderId || !refund.sellerId || refund.commissionReversalPaise == null) {
        throw new Error("order refund has no split");
      }
      // refunds from before the ledger have no tax share: the seller line took it
      const tax = refund.taxReversalPaise ?? 0;
      return [
        {
          ...base,
          key: `ORDER_REFUND:${base.sourceId}`,
          kind: "ORDER_REFUND",
          description: `Refund ${base.sourceId}`,
          lines: orderRefundLines({
            orderId: refund.orderId.toString(),
            sellerId: refund.sellerId.toString(),
            amountPaise: refund.amountPaise,
            commissionReversalPaise: refund.commissionReversalPaise,
            taxReversalPaise: tax,
            sellerAdjustmentPaise:
              refund.sellerAdjustmentPaise ??
              refund.amountPaise - refund.commissionReversalPaise - tax,
          }),
        },
      ];
    }
    default:
      return [];
  }
};

// delivers one event: its journals and the PUBLISHED mark commit together, so
// an event is either fully in the books or still waiting
const deliverEvent = async (event: OutboxRow) => {
  const drafts = await draftsFor(event);
  const posted = await postAll(drafts, async (session) => {
    await OutboxEvent.updateOne(
      { _id: event._id, status: "PENDING" },
      {
        $set: { status: "PUBLISHED", publishedAt: new Date(), lastError: null },
        $inc: { attempts: 1 },
      },
      { session },
    );
  });
  return posted.filter((p) => p.created).length;
};

// the publisher (jobs/ledger.job runs it every few seconds). oldest first; a
// failing event is noted and tried again next run, and does not block the rest.
export const publishOutbox = async (limit: number = LEDGER_LIMITS.OUTBOX_BATCH) => {
  const events = await OutboxEvent.find({ status: "PENDING" })
    .sort({ createdAt: 1, _id: 1 })
    .limit(limit)
    .lean();
  let published = 0;
  let journals = 0;
  let failed = 0;
  for (const event of events) {
    try {
      journals += await deliverEvent(event);
      published += 1;
    } catch (error) {
      failed += 1;
      await OutboxEvent.updateOne(
        { _id: event._id, status: "PENDING" },
        {
          $inc: { attempts: 1 },
          $set: { lastError: error instanceof Error ? error.message.slice(0, 500) : "unknown" },
        },
      );
    }
  }
  return { published, journals, failed };
};

// ---------- responses ----------

const toEntryResponse = (e: LedgerEntryRow) => ({
  id: e._id.toString(),
  journalId: e.journalId.toString(),
  accountId: e.accountId.toString(),
  accountCode: e.accountCode,
  accountType: e.accountType,
  kind: e.kind,
  currency: e.currency,
  side: e.side,
  amountPaise: e.amountPaise,
  sellerId: e.sellerId?.toString() ?? null,
  orderId: e.orderId?.toString() ?? null,
  postedAt: e.postedAt.toISOString(),
});

const toJournalResponse = (j: LedgerJournalRow, entries: LedgerEntryRow[]) => ({
  id: j._id.toString(),
  key: j.key,
  kind: j.kind,
  currency: j.currency,
  totalPaise: j.totalPaise,
  description: j.description,
  sourceType: j.sourceType,
  sourceId: j.sourceId,
  eventId: j.eventId?.toString() ?? null,
  reversalOf: j.reversalOf?.toString() ?? null,
  postedBy: j.postedBy?.toString() ?? null,
  reason: j.reason ?? null,
  postedAt: j.postedAt.toISOString(),
  lines: entries.map(toEntryResponse),
});

const withLines = async (journals: LedgerJournalRow[]) => {
  const entries = await LedgerEntry.find({
    journalId: mongoose.trusted({ $in: journals.map((j) => j._id) }),
  })
    .sort({ _id: 1 })
    .lean<LedgerEntryRow[]>();
  return journals.map((j) =>
    toJournalResponse(
      j,
      entries.filter((e) => e.journalId.equals(j._id)),
    ),
  );
};

// ---------- reading (admin) ----------

const dateRange = (from?: Date, to?: Date) =>
  from || to
    ? {
        postedAt: mongoose.trusted({
          ...(from ? { $gte: from } : {}),
          ...(to ? { $lt: to } : {}),
        }),
      }
    : {};

export const ledgerIdParamsSchema = z.object({ id: objectIdSchema });

export const accountListQuerySchema = paginationQuerySchema.extend({
  currency: currencySchema.optional(),
  code: z.enum(LEDGER_ACCOUNT_CODES).optional(),
  sellerId: objectIdSchema.optional(),
});

// sums of debits and credits per account (or anything else), from the entries
const sumEntries = async (match: Record<string, unknown>, by: string) =>
  LedgerEntry.aggregate<{ _id: unknown; debits: number; credits: number; count: number }>([
    { $match: match },
    {
      $group: {
        _id: `$${by}`,
        debits: { $sum: { $cond: [{ $eq: ["$side", "DEBIT"] }, "$amountPaise", 0] } },
        credits: { $sum: { $cond: [{ $eq: ["$side", "CREDIT"] }, "$amountPaise", 0] } },
        count: { $sum: 1 },
      },
    },
  ]);

export const listAccounts = async (query: z.infer<typeof accountListQuerySchema>) => {
  const filter = {
    ...(query.currency ? { currency: query.currency } : {}),
    ...(query.code ? { code: query.code } : {}),
    ...(query.sellerId ? { sellerId: query.sellerId } : {}),
  };
  const [rows, total] = await Promise.all([
    LedgerAccount.find(filter)
      .sort({ code: 1, currency: 1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    LedgerAccount.countDocuments(filter),
  ]);
  const sums = await sumEntries({ accountId: { $in: rows.map((r) => r._id) } }, "accountId");
  const byId = new Map(sums.map((s) => [String(s._id), s]));
  const accounts = rows.map((a) => {
    const s = byId.get(a._id.toString());
    const debits = s?.debits ?? 0;
    const credits = s?.credits ?? 0;
    return {
      id: a._id.toString(),
      code: a.code,
      type: a.type,
      name: a.name,
      currency: a.currency,
      sellerId: a.sellerId?.toString() ?? null,
      debitsPaise: debits,
      creditsPaise: credits,
      balancePaise: accountBalance(a.type, debits, credits),
      entryCount: s?.count ?? 0,
    };
  });
  return { accounts, total };
};

export const journalListQuerySchema = paginationQuerySchema.extend({
  kind: z.enum(JOURNAL_KINDS).optional(),
  currency: currencySchema.optional(),
  sourceType: z.string().trim().min(1).max(40).optional(),
  sourceId: z.string().trim().min(1).max(100).optional(),
  // journals with a line about this seller / order
  sellerId: objectIdSchema.optional(),
  orderId: objectIdSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const listJournals = async (query: z.infer<typeof journalListQuerySchema>) => {
  const filter: Record<string, unknown> = {
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.currency ? { currency: query.currency } : {}),
    ...(query.sourceType ? { sourceType: query.sourceType } : {}),
    ...(query.sourceId ? { sourceId: query.sourceId } : {}),
    ...dateRange(query.from, query.to),
  };
  if (query.sellerId || query.orderId) {
    const ids = await LedgerEntry.distinct("journalId", {
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
    });
    filter._id = mongoose.trusted({ $in: ids });
  }
  const [rows, total] = await Promise.all([
    LedgerJournal.find(filter)
      .sort({ postedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<LedgerJournalRow[]>(),
    LedgerJournal.countDocuments(filter),
  ]);
  return { journals: await withLines(rows), total };
};

export const getJournal = async (id: string) => {
  const journal = await LedgerJournal.findById(id).lean<LedgerJournalRow>();
  if (!journal) throw notFound("Journal not found");
  const [response] = await withLines([journal]);
  if (!response) throw notFound("Journal not found");
  const reversal = await LedgerJournal.findOne({ reversalOf: journal._id }).lean();
  return { ...response, reversedBy: reversal?._id.toString() ?? null };
};

export const entryListQuerySchema = paginationQuerySchema.extend({
  accountId: objectIdSchema.optional(),
  code: z.enum(LEDGER_ACCOUNT_CODES).optional(),
  kind: z.enum(JOURNAL_KINDS).optional(),
  currency: currencySchema.optional(),
  sellerId: objectIdSchema.optional(),
  orderId: objectIdSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const pageEntries = async (
  filter: Record<string, unknown>,
  query: { page: number; limit: number },
) => {
  const [rows, total] = await Promise.all([
    LedgerEntry.find(filter)
      .sort({ postedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<LedgerEntryRow[]>(),
    LedgerEntry.countDocuments(filter),
  ]);
  return { entries: rows.map(toEntryResponse), total };
};

export const listEntries = (query: z.infer<typeof entryListQuerySchema>) =>
  pageEntries(
    {
      ...(query.accountId ? { accountId: query.accountId } : {}),
      ...(query.code ? { accountCode: query.code } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.currency ? { currency: query.currency } : {}),
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...dateRange(query.from, query.to),
    },
    query,
  );

export const trialBalanceQuerySchema = z.object({
  currency: currencySchema,
  // balances as they stood just before this moment
  to: z.coerce.date().optional(),
});

// every account code's totals in one currency. debits always equal credits if
// the ledger is sound (every journal balances)
export const trialBalance = async (query: z.infer<typeof trialBalanceQuerySchema>) => {
  const sums = await sumEntries(
    {
      currency: query.currency,
      ...(query.to ? { postedAt: { $lt: query.to } } : {}),
    },
    "accountCode",
  );
  const byCode = new Map(sums.map((s) => [String(s._id), s]));
  let debits = 0;
  let credits = 0;
  const accounts = LEDGER_ACCOUNT_CODES.map((code) => {
    const s = byCode.get(code);
    const type = LEDGER_ACCOUNTS[code].type;
    const d = s?.debits ?? 0;
    const c = s?.credits ?? 0;
    debits += d;
    credits += c;
    return {
      code,
      type,
      name: LEDGER_ACCOUNTS[code].name,
      debitsPaise: d,
      creditsPaise: c,
      balancePaise: accountBalance(type, d, c),
    };
  });
  return {
    currency: query.currency,
    asOf: iso(query.to ?? null),
    accounts,
    totalDebitsPaise: debits,
    totalCreditsPaise: credits,
    balanced: debits === credits,
  };
};

export const commissionReportQuerySchema = z.object({
  currency: currencySchema,
  sellerId: objectIdSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

// commission earned per seller: charged on captures, minus what refunds gave back
export const commissionReport = async (query: z.infer<typeof commissionReportQuerySchema>) => {
  const match: Record<string, unknown> = {
    accountCode: "COMMISSION_REVENUE",
    currency: query.currency,
    ...(query.sellerId ? { sellerId: new mongoose.Types.ObjectId(query.sellerId) } : {}),
  };
  if (query.from || query.to) {
    match.postedAt = {
      ...(query.from ? { $gte: query.from } : {}),
      ...(query.to ? { $lt: query.to } : {}),
    };
  }
  const sums = await sumEntries(match, "sellerId");
  const sellers = sums
    .map((s) => ({
      sellerId: s._id instanceof mongoose.Types.ObjectId ? s._id.toString() : null,
      chargedPaise: s.credits,
      reversedPaise: s.debits,
      netPaise: s.credits - s.debits,
    }))
    .sort((a, b) => b.netPaise - a.netPaise);
  return {
    currency: query.currency,
    from: iso(query.from ?? null),
    to: iso(query.to ?? null),
    sellers,
    totalNetPaise: sellers.reduce((sum, s) => sum + s.netPaise, 0),
  };
};

// ---------- seller balances (projection) ----------

// the seller payable balances as the entries say
const payableFromEntries = async (session?: ClientSession) => {
  const rows = await LedgerEntry.aggregate<{
    _id: { sellerId: mongoose.Types.ObjectId; currency: CurrencyCode };
    debits: number;
    credits: number;
    count: number;
    last: Date;
  }>([
    { $match: { accountCode: "SELLER_PAYABLE" } },
    {
      $group: {
        _id: { sellerId: "$sellerId", currency: "$currency" },
        debits: { $sum: { $cond: [{ $eq: ["$side", "DEBIT"] }, "$amountPaise", 0] } },
        credits: { $sum: { $cond: [{ $eq: ["$side", "CREDIT"] }, "$amountPaise", 0] } },
        count: { $sum: 1 },
        last: { $max: "$postedAt" },
      },
    },
  ]).session(session ?? null);
  return new Map(rows.map((r) => [`${r._id.sellerId.toString()}:${r._id.currency}`, r]));
};

// compares every seller balance with the ledger; returns the ones that differ
export const verifySellerBalances = async () => {
  const truth = await payableFromEntries();
  const stored = await SellerBalance.find().lean();
  const mismatches = [];
  const seen = new Set<string>();
  for (const b of stored) {
    const key = `${b.sellerId.toString()}:${b.currency}`;
    seen.add(key);
    const t = truth.get(key);
    const expected = t ? t.credits - t.debits : 0;
    if (b.balancePaise !== expected || b.entryCount !== (t?.count ?? 0)) {
      mismatches.push({
        sellerId: b.sellerId.toString(),
        currency: b.currency,
        storedPaise: b.balancePaise,
        ledgerPaise: expected,
      });
    }
  }
  for (const [key, t] of truth) {
    if (seen.has(key)) continue;
    mismatches.push({
      sellerId: t._id.sellerId.toString(),
      currency: t._id.currency,
      storedPaise: null,
      ledgerPaise: t.credits - t.debits,
    });
  }
  return { checked: stored.length, mismatches };
};

// recomputes every seller balance from the entries. a snapshot transaction, so
// a posting that lands meanwhile conflicts and one of the two is retried.
export const rebuildSellerBalances = async (user: AuthUser, meta: RequestMeta) => {
  const before = await verifySellerBalances();
  const rebuilt = await runInTransaction(async (session) => {
    const truth = await payableFromEntries(session);
    const stored = await SellerBalance.find({}, null, { session });
    const keys = new Map<string, { sellerId: string; currency: CurrencyCode }>();
    for (const t of truth.values()) {
      const sellerId = t._id.sellerId.toString();
      keys.set(`${sellerId}:${t._id.currency}`, { sellerId, currency: t._id.currency });
    }
    for (const b of stored) {
      const sellerId = b.sellerId.toString();
      keys.set(`${sellerId}:${b.currency}`, { sellerId, currency: b.currency });
    }
    for (const [key, { sellerId, currency }] of keys) {
      const t = truth.get(key);
      await SellerBalance.updateOne(
        { sellerId, currency },
        {
          $set: {
            balancePaise: t ? t.credits - t.debits : 0,
            creditsPaise: t?.credits ?? 0,
            debitsPaise: t?.debits ?? 0,
            entryCount: t?.count ?? 0,
            lastPostedAt: t?.last ?? null,
          },
        },
        { session, upsert: true },
      );
    }
    await recordAudit(
      {
        actorId: user.id,
        action: "ledger.balances_rebuilt",
        targetType: "SellerBalance",
        metadata: { balances: keys.size, mismatchesFixed: before.mismatches.length },
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return keys.size;
  });
  return { rebuilt, mismatchesFixed: before.mismatches };
};

// ---------- integrity ----------

// everything that must always hold. any problem here means a bug or someone
// writing to the collections around the models.
export const checkIntegrity = async () => {
  const unbalanced = await LedgerJournal.aggregate<{
    _id: mongoose.Types.ObjectId;
    key: string;
    totalPaise: number;
    debits: number;
    credits: number;
  }>([
    {
      $lookup: {
        from: "ledgerEntries",
        localField: "_id",
        foreignField: "journalId",
        as: "e",
        pipeline: [{ $project: { side: 1, amountPaise: 1 } }],
      },
    },
    {
      $project: {
        key: 1,
        totalPaise: 1,
        lineCount: 1,
        count: { $size: "$e" },
        debits: {
          $sum: {
            $map: {
              input: "$e",
              in: { $cond: [{ $eq: ["$$this.side", "DEBIT"] }, "$$this.amountPaise", 0] },
            },
          },
        },
        credits: {
          $sum: {
            $map: {
              input: "$e",
              in: { $cond: [{ $eq: ["$$this.side", "CREDIT"] }, "$$this.amountPaise", 0] },
            },
          },
        },
      },
    },
    {
      $match: {
        $expr: {
          $or: [
            { $ne: ["$debits", "$credits"] },
            { $ne: ["$debits", "$totalPaise"] },
            { $ne: ["$count", "$lineCount"] },
          ],
        },
      },
    },
    { $limit: 100 },
  ]);

  const orphans = await LedgerEntry.aggregate<{ _id: mongoose.Types.ObjectId }>([
    { $lookup: { from: "ledgerJournals", localField: "journalId", foreignField: "_id", as: "j" } },
    { $match: { j: { $size: 0 } } },
    { $project: { _id: 1 } },
    { $limit: 100 },
  ]);

  const trial = await sumEntries({}, "currency");
  const currencies = trial.map((t) => ({
    currency: String(t._id),
    debitsPaise: t.debits,
    creditsPaise: t.credits,
    balanced: t.debits === t.credits,
  }));

  const sellerBalances = await verifySellerBalances();

  const [pending, failing, oldest] = await Promise.all([
    OutboxEvent.countDocuments({ status: "PENDING" }),
    OutboxEvent.countDocuments({ status: "PENDING", lastError: mongoose.trusted({ $ne: null }) }),
    OutboxEvent.findOne({ status: "PENDING" }).sort({ createdAt: 1 }).lean(),
  ]);

  const ok =
    unbalanced.length === 0 &&
    orphans.length === 0 &&
    currencies.every((c) => c.balanced) &&
    sellerBalances.mismatches.length === 0 &&
    failing === 0;

  return {
    ok,
    unbalancedJournals: unbalanced.map((j) => ({
      id: j._id.toString(),
      key: j.key,
      totalPaise: j.totalPaise,
      debitsPaise: j.debits,
      creditsPaise: j.credits,
    })),
    orphanEntries: orphans.map((o) => o._id.toString()),
    currencies,
    sellerBalanceMismatches: sellerBalances.mismatches,
    outbox: {
      pending,
      failing,
      oldestPendingAt: iso(oldest?.createdAt ?? null),
    },
  };
};

// ---------- manual journals (super admin) ----------

const reasonSchema = z.string().trim().min(5).max(LEDGER_LIMITS.REASON_MAX_LENGTH);

export const adjustmentSchema = z.object({
  currency: currencySchema,
  reason: reasonSchema,
  lines: z
    .array(
      z.object({
        account: z.enum(LEDGER_ACCOUNT_CODES),
        side: z.enum(LEDGER_SIDES),
        amountPaise: amountPaiseSchema.min(1),
        sellerId: objectIdSchema.nullable().default(null),
        orderId: objectIdSchema.nullable().default(null),
      }),
    )
    .min(2)
    .max(LEDGER_LIMITS.LINES_PER_JOURNAL),
});

export const reverseJournalSchema = z.object({ reason: reasonSchema });

const audit = (
  user: AuthUser,
  action: string,
  journalId: string,
  metadata: Record<string, unknown>,
  meta: RequestMeta,
  session: ClientSession,
) =>
  recordAudit(
    {
      actorId: user.id,
      action,
      targetType: "LedgerJournal",
      targetId: journalId,
      metadata,
      ip: meta.ip,
      requestId: meta.requestId,
    },
    session,
  );

// a balanced journal of the super admin's choice (goodwill credit to a seller,
// fixing a wrong fee...). the reason is kept on the journal and in the audit log.
export const postAdjustment = async (
  user: AuthUser,
  input: z.infer<typeof adjustmentSchema>,
  meta: RequestMeta,
) => {
  const lines: LedgerLine[] = input.lines.map((l) => ({ ...l }));
  checkJournal(lines);
  const sellerIds = [...new Set(lines.flatMap((l) => (l.sellerId ? [l.sellerId] : [])))];
  const found = await Seller.countDocuments({ _id: mongoose.trusted({ $in: sellerIds }) });
  if (found !== sellerIds.length) throw notFound("Seller not found");

  const id = new mongoose.Types.ObjectId().toString();
  const draft: JournalDraft = {
    key: `ADJUSTMENT:${id}`,
    kind: "ADJUSTMENT",
    currency: input.currency,
    description: "Manual adjustment",
    sourceType: "Manual",
    sourceId: id,
    postedBy: user.id,
    reason: input.reason,
    lines,
  };
  let journalId = "";
  await postAll([draft], async (session, [posted]) => {
    journalId = posted?.journal._id.toString() ?? "";
    await audit(
      user,
      "ledger.adjusted",
      journalId,
      { currency: input.currency, reason: input.reason, lines: input.lines.length },
      meta,
      session,
    );
  });
  return getJournal(journalId);
};

// cancels a posted journal with its mirror image. the original stays as it is;
// both show in every report. a journal is reversed at most once, and a
// reversal itself is not reversed (post an adjustment instead).
export const reverseJournal = async (
  user: AuthUser,
  journalId: string,
  input: z.infer<typeof reverseJournalSchema>,
  meta: RequestMeta,
) => {
  const original = await LedgerJournal.findById(journalId).lean<LedgerJournalRow>();
  if (!original) throw notFound("Journal not found");
  if (original.kind === "REVERSAL") throw conflict("A reversal cannot be reversed");
  if (await LedgerJournal.exists({ reversalOf: original._id })) {
    throw conflict("This journal is already reversed");
  }
  const entries = await LedgerEntry.find({ journalId: original._id })
    .sort({ _id: 1 })
    .lean<LedgerEntryRow[]>();
  const lines = reverseLines(
    entries.map((e) => ({
      account: e.accountCode,
      side: e.side,
      amountPaise: e.amountPaise,
      sellerId: e.sellerId?.toString() ?? null,
      orderId: e.orderId?.toString() ?? null,
    })),
  );
  const draft: JournalDraft = {
    key: `REVERSAL:${journalId}`,
    kind: "REVERSAL",
    currency: original.currency,
    description: `Reversal of ${original.key}`,
    sourceType: "LedgerJournal",
    sourceId: journalId,
    reversalOf: original._id,
    postedBy: user.id,
    reason: input.reason,
    lines,
  };
  let reversalId = "";
  try {
    await postAll([draft], async (session, [posted]) => {
      // another request reversed it at the same moment
      if (!posted?.created) throw conflict("This journal is already reversed");
      reversalId = posted.journal._id.toString();
      await audit(
        user,
        "ledger.reversed",
        journalId,
        { reversalId, reason: input.reason, originalKey: original.key },
        meta,
        session,
      );
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) throw conflict("This journal is already reversed");
    throw error;
  }
  return getJournal(reversalId);
};

// ---------- seller earnings ----------

const sellerOf = async (user: AuthUser) => {
  const seller = await Seller.findOne({ userId: user.id }).lean();
  if (!seller) throw forbidden("Only sellers have earnings");
  return seller._id;
};

// what the seller has earned, from their own lines only: sales, the platform's
// commission, gst held, refunds, adjustments, and what we owe them now
export const getMyEarnings = async (user: AuthUser) => {
  const sellerId = await sellerOf(user);
  const [balances, sums] = await Promise.all([
    SellerBalance.find({ sellerId }).sort({ currency: 1 }).lean(),
    LedgerEntry.aggregate<{
      _id: { currency: CurrencyCode; code: LedgerAccountCode; kind: JournalKind; side: LedgerSide };
      total: number;
    }>([
      { $match: { sellerId } },
      {
        $group: {
          _id: { currency: "$currency", code: "$accountCode", kind: "$kind", side: "$side" },
          total: { $sum: "$amountPaise" },
        },
      },
    ]),
  ]);
  const sum = (
    currency: string,
    test: (k: { code: string; kind: string; side: string }) => boolean,
  ) =>
    sums.filter((s) => s._id.currency === currency && test(s._id)).reduce((a, s) => a + s.total, 0);
  const net = (currency: string, code: LedgerAccountCode) =>
    sum(currency, (k) => k.code === code && k.side === "CREDIT") -
    sum(currency, (k) => k.code === code && k.side === "DEBIT");

  const currencies = [
    ...new Set([...balances.map((b) => b.currency), ...sums.map((s) => s._id.currency)]),
  ].sort();
  return currencies.map((currency) => {
    const balance = balances.find((b) => b.currency === currency);
    return {
      currency,
      // what the customers paid for this seller's orders
      grossSalesPaise: sum(
        currency,
        (k) => k.code === "PAYMENT_CLEARING" && k.kind === "CAPTURE" && k.side === "DEBIT",
      ),
      refundedToCustomersPaise: sum(
        currency,
        (k) => k.code === "PAYMENT_CLEARING" && k.kind === "ORDER_REFUND" && k.side === "CREDIT",
      ),
      commissionPaise: net(currency, "COMMISSION_REVENUE"),
      taxHeldPaise: net(currency, "TAX_LIABILITY"),
      adjustmentsPaise:
        sum(
          currency,
          (k) =>
            k.code === "SELLER_PAYABLE" &&
            (k.kind === "ADJUSTMENT" || k.kind === "REVERSAL") &&
            k.side === "CREDIT",
        ) -
        sum(
          currency,
          (k) =>
            k.code === "SELLER_PAYABLE" &&
            (k.kind === "ADJUSTMENT" || k.kind === "REVERSAL") &&
            k.side === "DEBIT",
        ),
      // what we owe the seller now (paid out in phase 9)
      balancePaise: balance?.balancePaise ?? 0,
      lastPostedAt: iso(balance?.lastPostedAt ?? null),
    };
  });
};

export const earningsEntriesQuerySchema = paginationQuerySchema.extend({
  currency: currencySchema.optional(),
  kind: z.enum(JOURNAL_KINDS).optional(),
  orderId: objectIdSchema.optional(),
});

// the seller's own payable lines; the fixed filter goes last so a query value
// can never widen it
export const listMyEarningEntries = async (
  user: AuthUser,
  query: z.infer<typeof earningsEntriesQuerySchema>,
) => {
  const sellerId = await sellerOf(user);
  return pageEntries(
    {
      ...(query.currency ? { currency: query.currency } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      accountCode: "SELLER_PAYABLE",
      sellerId,
    },
    query,
  );
};
