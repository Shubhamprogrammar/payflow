import mongoose from "mongoose";
import { z } from "zod";
import {
  SETTLEMENT_LIMITS,
  SETTLEMENT_STATUSES,
  TRANSFER_STATUSES,
  type CurrencyCode,
  type JournalKind,
  type PayoutRail,
  type TransferStatus,
} from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import { LedgerEntry } from "../models/ledger-entry.model.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { Seller } from "../models/seller.model.js";
import { Settlement, type SettlementDocument } from "../models/settlement.model.js";
import { Transfer, type TransferDocument } from "../models/transfer.model.js";
import { conflict, createAppError, isDuplicateKeyError, notFound } from "../utils/errors.js";
import {
  payoutFailedLines,
  payoutInitiatedLines,
  payoutProcessedLines,
  payoutReversedLines,
  type LedgerLine,
} from "../utils/ledger.js";
import {
  batchStatus,
  localDate,
  OPEN_TRANSFER_STATUSES,
  planBatch,
  splitEarnings,
  transferStatusesThatCanBecome,
  type PayableGroup,
} from "../utils/settlement.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import { bookJournals } from "./ledger.service.js";
import type { PaymentDeps } from "./payment-provider.service.js";
import type { PayoutSimulator } from "./payout-simulator.js";
import {
  isProviderError,
  type PaymentProvider,
  type ProviderTransfer,
} from "./providers/payment-provider.js";

// seller payouts. a batch works out what each seller can be paid (the ledger
// balance, less orders still in the refund window and payouts not finished),
// and sends one transfer per seller over a rail (the simulator, or razorpay
// route). a transfer moves CALCULATED -> INITIATED -> PROCESSED -> SETTLED, or
// FAILED / REVERSED; every move that changes what we owe posts its journal in
// the same transaction. rails are only called outside transactions.

export interface SettlementDeps extends PaymentDeps {
  simulator: PayoutSimulator;
}

type Rail = Pick<PaymentProvider, "createTransfer" | "fetchTransfer" | "listTransfers">;

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

// ---------- rails ----------

// which rail pays a currency. with route, only rupees can be paid for real;
// other currencies wait (RAIL_UNAVAILABLE) rather than being "paid" by a simulator
const railForCurrency = (currency: CurrencyCode, deps: SettlementDeps): PayoutRail | null => {
  if (deps.config.settlements.rail === "SIMULATOR") return "SIMULATOR";
  return currency === "INR" ? "RAZORPAY_ROUTE" : null;
};

const railCalls = (rail: PayoutRail, deps: SettlementDeps, now: Date): Rail => {
  if (rail === "SIMULATOR") {
    return {
      createTransfer: deps.simulator.createTransfer,
      fetchTransfer: (id) => deps.simulator.fetchTransfer(id, now),
      listTransfers: deps.simulator.listTransfers,
    };
  }
  const razorpay = deps.providers.get("RAZORPAY");
  if (!razorpay) throw createAppError("SERVICE_UNAVAILABLE", "Razorpay is not configured");
  return razorpay;
};

// ---------- earnings ----------

interface EarningsRow {
  sellerId: string;
  currency: CurrencyCode;
  groups: PayableGroup[];
  inTransitPaise: number;
}

// what each seller is owed, per currency, from the ledger and the open transfers
const loadEarnings = async (sellerId?: mongoose.Types.ObjectId) => {
  const match = sellerId ? { sellerId } : {};
  const [groups, open] = await Promise.all([
    LedgerEntry.aggregate<{
      _id: {
        sellerId: mongoose.Types.ObjectId;
        currency: CurrencyCode;
        orderId: mongoose.Types.ObjectId | null;
      };
      credits: number;
      debits: number;
      first: Date;
    }>([
      { $match: { accountCode: "SELLER_PAYABLE", ...match } },
      {
        $group: {
          _id: { sellerId: "$sellerId", currency: "$currency", orderId: "$orderId" },
          credits: { $sum: { $cond: [{ $eq: ["$side", "CREDIT"] }, "$amountPaise", 0] } },
          debits: { $sum: { $cond: [{ $eq: ["$side", "DEBIT"] }, "$amountPaise", 0] } },
          first: { $min: "$postedAt" },
        },
      },
    ]),
    Transfer.aggregate<{
      _id: { sellerId: mongoose.Types.ObjectId; currency: CurrencyCode };
      total: number;
    }>([
      { $match: { status: { $in: OPEN_TRANSFER_STATUSES }, ...match } },
      {
        $group: {
          _id: { sellerId: "$sellerId", currency: "$currency" },
          total: { $sum: "$amountPaise" },
        },
      },
    ]),
  ]);
  const rows = new Map<string, EarningsRow>();
  const row = (id: mongoose.Types.ObjectId, currency: CurrencyCode) => {
    const key = `${id.toString()}:${currency}`;
    let r = rows.get(key);
    if (!r) {
      r = { sellerId: id.toString(), currency, groups: [], inTransitPaise: 0 };
      rows.set(key, r);
    }
    return r;
  };
  for (const g of groups) {
    row(g._id.sellerId, g._id.currency).groups.push({
      orderId: g._id.orderId?.toString() ?? null,
      creditsPaise: g.credits,
      debitsPaise: g.debits,
      firstPostedAt: g.first,
    });
  }
  for (const o of open) row(o._id.sellerId, o._id.currency).inTransitPaise = o.total;
  return [...rows.values()];
};

const sellersById = async (ids: readonly string[]) => {
  const sellers = await Seller.find({ _id: mongoose.trusted({ $in: ids }) }).lean();
  return new Map(sellers.map((s) => [s._id.toString(), s]));
};

const breakdown = (r: EarningsRow, onHold: boolean, now: Date, deps: SettlementDeps) =>
  splitEarnings({
    groups: r.groups,
    inTransitPaise: r.inTransitPaise,
    onHold,
    now,
    holdDays: deps.config.settlements.holdDays,
  });

// what a batch made now would pay, and why the others would be skipped
const plan = async (now: Date, deps: SettlementDeps) => {
  const rows = await loadEarnings();
  const sellers = await sellersById(rows.map((r) => r.sellerId));
  const candidates = rows.map((r) => {
    const seller = sellers.get(r.sellerId);
    const onHold = Boolean(seller?.payoutHold);
    return {
      sellerId: r.sellerId,
      currency: r.currency,
      approved: seller?.status === "APPROVED",
      onHold,
      transferOpen: r.inTransitPaise > 0,
      availablePaise: breakdown(r, onHold, now, deps).availablePaise,
      rail: railForCurrency(r.currency, deps),
      accountId: seller?.routeAccountId ?? null,
    };
  });
  return planBatch(candidates, deps.config.settlements.minPayoutPaise);
};

// ---------- moving a transfer ----------

const NOT_MOVED = new Error("transfer already moved");

const journalFor = (
  kind: JournalKind,
  transfer: TransferDocument,
  lines: LedgerLine[],
  description: string,
) => ({
  key: `${kind}:${transfer._id.toString()}`,
  kind,
  currency: transfer.currency,
  description,
  sourceType: "Transfer",
  sourceId: transfer._id.toString(),
  lines,
});

// one conditional status move, with its journal (if any) in the same
// transaction. null when someone else moved it first.
const moveTransfer = async (
  transfer: TransferDocument,
  to: TransferStatus,
  set: Record<string, unknown>,
  journal: ReturnType<typeof journalFor> | null,
) => {
  const result: { doc: TransferDocument | null } = { doc: null };
  try {
    await bookJournals(journal ? [journal] : [], async (session) => {
      result.doc = await Transfer.findOneAndUpdate(
        {
          _id: transfer._id,
          status: mongoose.trusted({ $in: transferStatusesThatCanBecome(to) }),
        },
        { $set: { status: to, ...set } },
        { session, returnDocument: "after" },
      );
      if (!result.doc) throw NOT_MOVED;
      // the seller hears when money reached them, or a sent payout failed
      const failedAfterSend = to === "FAILED" && transfer.status === "INITIATED";
      if (to === "PROCESSED" || failedAfterSend) {
        await OutboxEvent.create(
          [
            {
              type: to === "PROCESSED" ? "payout.processed" : "payout.failed",
              aggregateType: "Transfer",
              aggregateId: transfer._id.toString(),
              payload: {
                sellerId: transfer.sellerId.toString(),
                amountPaise: transfer.amountPaise,
                currency: transfer.currency,
                reason: failedAfterSend ? (result.doc.lastError?.description ?? null) : null,
              },
            },
          ],
          { session },
        );
      }
    });
  } catch (error) {
    if (error === NOT_MOVED) return null;
    throw error;
  }
  await refreshBatch(transfer.settlementId);
  return result.doc;
};

const reload = async (transfer: TransferDocument) =>
  (await Transfer.findById(transfer._id)) ?? transfer;

// the batch's counts and status, recomputed from its transfers
const refreshBatch = async (settlementId: mongoose.Types.ObjectId) => {
  const transfers = await Transfer.find({ settlementId }, { status: 1 }).lean();
  const counts: Record<string, number> = {};
  for (const t of transfers) counts[t.status] = (counts[t.status] ?? 0) + 1;
  const status = batchStatus(transfers.map((t) => t.status));
  await Settlement.updateOne(
    { _id: settlementId },
    {
      $set: {
        counts,
        status,
        completedAt: status === "PROCESSING" ? null : new Date(),
      },
    },
  );
};

const failTransfer = async (
  transfer: TransferDocument,
  error: { code: string | null; description: string },
  now: Date,
) => {
  const set = { failedAt: now, openKey: null, lastError: error };
  // nothing was committed for a transfer that was never sent: no journal
  const journal =
    transfer.status === "INITIATED"
      ? journalFor(
          "PAYOUT_FAILED",
          transfer,
          payoutFailedLines(transfer.amountPaise, transfer.sellerId.toString()),
          `Payout ${transfer._id.toString()} failed`,
        )
      : null;
  return (await moveTransfer(transfer, "FAILED", set, journal)) ?? reload(transfer);
};

// applies what the rail says about a transfer. only moves forward.
const applyRailState = async (transfer: TransferDocument, pt: ProviderTransfer, now: Date) => {
  let t = transfer;
  if (t.providerStatus !== pt.status || !t.providerTransferId) {
    // the rail answered, so an old "no answer" error no longer applies
    await Transfer.updateOne(
      { _id: t._id },
      { $set: { providerStatus: pt.status, providerTransferId: pt.id, lastError: null } },
    );
    t = await reload(t);
  }
  const sellerId = t.sellerId.toString();
  if (pt.status === "FAILED" && t.status === "INITIATED") {
    return failTransfer(t, { code: "RAIL_FAILED", description: "The transfer failed" }, now);
  }
  if (pt.status === "REVERSED") {
    if (t.status === "INITIATED") {
      return failTransfer(t, { code: "RAIL_REVERSED", description: "Reversed before use" }, now);
    }
    if (t.status === "PROCESSED" || t.status === "SETTLED") {
      const journal = journalFor(
        "PAYOUT_REVERSED",
        t,
        payoutReversedLines(t.amountPaise, sellerId),
        `Payout ${t._id.toString()} came back`,
      );
      return (await moveTransfer(t, "REVERSED", { reversedAt: now }, journal)) ?? reload(t);
    }
  }
  if (pt.status === "PROCESSED") {
    if (t.status === "INITIATED") {
      const journal = journalFor(
        "PAYOUT_PROCESSED",
        t,
        payoutProcessedLines(t.amountPaise, sellerId),
        `Payout ${t._id.toString()} processed`,
      );
      t =
        (await moveTransfer(t, "PROCESSED", { processedAt: now, openKey: null }, journal)) ??
        (await reload(t));
    }
    if (pt.settled && t.status === "PROCESSED") {
      t = (await moveTransfer(t, "SETTLED", { settledAt: now }, null)) ?? (await reload(t));
    }
  }
  return t;
};

// sends a transfer to its rail. no answer leaves it INITIATED: the sync finds
// it by our receipt, or sends it again once it is clear the rail has none.
const submit = async (transfer: TransferDocument, deps: SettlementDeps, now: Date) => {
  try {
    const pt = await railCalls(transfer.rail, deps, now).createTransfer({
      accountId: transfer.accountId ?? "SIMULATED",
      amountPaise: transfer.amountPaise,
      currency: transfer.currency,
      receipt: transfer._id.toString(),
      notes: {
        settlementId: transfer.settlementId.toString(),
        sellerId: transfer.sellerId.toString(),
      },
    });
    await Transfer.updateOne({ _id: transfer._id }, { $set: { lastError: null } });
    return await applyRailState(await reload(transfer), pt, now);
  } catch (error) {
    if (isProviderError(error) && error.kind === "REJECTED") {
      return failTransfer(
        transfer,
        { code: error.providerCode ?? "REJECTED", description: error.message },
        now,
      );
    }
    deps.logger.warn({ err: error, transferId: transfer._id }, "Payout rail did not answer");
    await Transfer.updateOne(
      { _id: transfer._id },
      {
        $set: {
          lastError: {
            code: "NO_ANSWER",
            description: error instanceof Error ? error.message : "No answer",
          },
        },
      },
    );
    return reload(transfer);
  }
};

// CALCULATED -> INITIATED is claimed first (with the "money committed" journal),
// so only one worker ever sends a transfer
const sendTransfer = async (transfer: TransferDocument, deps: SettlementDeps, now: Date) => {
  // a rail that is not configured: leave it CALCULATED for the next run
  railCalls(transfer.rail, deps, now);
  const journal = journalFor(
    "PAYOUT_INITIATED",
    transfer,
    payoutInitiatedLines(transfer.amountPaise, transfer.sellerId.toString()),
    `Payout ${transfer._id.toString()} sent`,
  );
  const claimed = await moveTransfer(
    transfer,
    "INITIATED",
    { initiatedAt: now, lastSubmittedAt: now, lastSyncedAt: now, submitAttempts: 1 },
    journal,
  );
  return claimed ? submit(claimed, deps, now) : reload(transfer);
};

// asks the rail where a transfer is and applies it. safe to run any number of
// times, from the job, an admin or reconciliation.
export const syncTransfer = async (
  transfer: TransferDocument,
  deps: SettlementDeps,
  now = new Date(),
) => {
  if (transfer.status === "CALCULATED") return sendTransfer(transfer, deps, now);
  // SETTLED is only checked when asked (admin sync, reconciliation): the rail
  // can still pull a settled transfer back. the job leaves it alone.
  if (!["INITIATED", "PROCESSED", "SETTLED"].includes(transfer.status)) return transfer;
  await Transfer.updateOne({ _id: transfer._id }, { $set: { lastSyncedAt: now } });
  const rail = railCalls(transfer.rail, deps, now);

  if (transfer.providerTransferId) {
    return applyRailState(transfer, await rail.fetchTransfer(transfer.providerTransferId), now);
  }
  // INITIATED with no answer yet: look for it by our receipt first
  const since = new Date((transfer.initiatedAt ?? transfer.createdAt).getTime() - 3_600_000);
  const found = (await rail.listTransfers(since, new Date(now.getTime() + 60_000))).find(
    (pt) => pt.receipt === transfer._id.toString(),
  );
  if (found) return applyRailState(transfer, found, now);

  const last = transfer.lastSubmittedAt ?? transfer.createdAt;
  if (now.getTime() - last.getTime() < SETTLEMENT_LIMITS.RECHECK_AFTER_MS) return transfer;
  if (transfer.submitAttempts >= SETTLEMENT_LIMITS.MAX_AUTO_SUBMITS) {
    return failTransfer(
      transfer,
      { code: "NOT_SUBMITTED", description: "The rail never received this transfer" },
      now,
    );
  }
  // the rail answered and has no such transfer: send again, one worker only
  const again = await Transfer.findOneAndUpdate(
    {
      _id: transfer._id,
      status: "INITIATED",
      providerTransferId: null,
      lastSubmittedAt: transfer.lastSubmittedAt,
    },
    { $set: { lastSubmittedAt: now }, $inc: { submitAttempts: 1 } },
    { returnDocument: "after" },
  );
  return again ? submit(again, deps, now) : reload(transfer);
};

// the verify job (every 2 minutes): sends transfers never sent (a crash after the
// batch was made), and checks open ones
export const syncTransfers = async (deps: SettlementDeps, now = new Date()) => {
  const stale = new Date(now.getTime() - SETTLEMENT_LIMITS.RECHECK_AFTER_MS);
  const [unsent, open] = await Promise.all([
    Transfer.find({ status: "CALCULATED" }).limit(200),
    Transfer.find({
      status: mongoose.trusted({ $in: ["INITIATED", "PROCESSED"] }),
      lastSyncedAt: mongoose.trusted({ $lt: stale }),
    })
      .sort({ lastSyncedAt: 1 })
      .limit(200),
  ]);
  let checked = 0;
  for (const transfer of [...unsent, ...open]) {
    try {
      await syncTransfer(transfer, deps, now);
      checked += 1;
    } catch (error) {
      deps.logger.warn({ err: error, transferId: transfer._id }, "Transfer sync failed");
    }
  }
  return { checked };
};

// ---------- batches ----------

// makes a batch and sends its transfers at once (fully automatic payouts).
// the scheduled batch of a day exists once, however often the job runs.
const createBatch = async (
  trigger: "SCHEDULED" | "MANUAL",
  user: AuthUser | null,
  meta: RequestMeta | null,
  deps: SettlementDeps,
  now: Date,
) => {
  const key =
    trigger === "SCHEDULED"
      ? `SCHEDULED:${localDate(now, deps.config.settlements.timezone)}`
      : `MANUAL:${new mongoose.Types.ObjectId().toString()}`;
  const existing = await Settlement.findOne({ key });
  if (existing) return existing;

  const { transfers, skipped } = await plan(now, deps);
  const totals = new Map<CurrencyCode, { amountPaise: number; transfers: number }>();
  for (const t of transfers) {
    const sum = totals.get(t.currency) ?? { amountPaise: 0, transfers: 0 };
    sum.amountPaise += t.amountPaise;
    sum.transfers += 1;
    totals.set(t.currency, sum);
  }

  let settlement: SettlementDocument;
  try {
    settlement = await runInTransaction(async (session) => {
      const [made] = await Settlement.create(
        [
          {
            key,
            trigger,
            createdBy: user?.id ?? null,
            status: transfers.length > 0 ? "PROCESSING" : "COMPLETED",
            minPayoutPaise: deps.config.settlements.minPayoutPaise,
            holdDays: deps.config.settlements.holdDays,
            cutoffAt: now,
            totals: [...totals].map(([currency, sum]) => ({ currency, ...sum })),
            skipped,
            counts: transfers.length > 0 ? { CALCULATED: transfers.length } : {},
            completedAt: transfers.length > 0 ? null : now,
          },
        ],
        { session },
      );
      if (!made) throw new Error("settlement was not created");
      await Transfer.insertMany(
        transfers.map((t) => ({
          ...t,
          settlementId: made._id,
          status: "CALCULATED",
          openKey: `${t.sellerId}:${t.currency}`,
        })),
        { session },
      );
      if (user) {
        await recordAudit(
          {
            actorId: user.id,
            action: "settlement.created",
            targetType: "Settlement",
            targetId: made._id.toString(),
            metadata: { transfers: transfers.length, skipped: skipped.length },
            ip: meta?.ip ?? null,
            requestId: meta?.requestId ?? null,
          },
          session,
        );
      }
      return made;
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const same = await Settlement.findOne({ key });
    if (same) return same;
    // a transfer for one of these sellers was opened by another batch meanwhile
    throw conflict("A payout for one of these sellers is already in progress, try again");
  }

  for (const transfer of await Transfer.find({ settlementId: settlement._id })) {
    try {
      await sendTransfer(transfer, deps, now);
    } catch (error) {
      // the verify job picks it up
      deps.logger.warn({ err: error, transferId: transfer._id }, "Payout could not be sent yet");
    }
  }
  await refreshBatch(settlement._id);
  return (await Settlement.findById(settlement._id)) ?? settlement;
};

// the weekly job
export const runScheduledSettlement = async (deps: SettlementDeps, now = new Date()) => {
  const batch = await createBatch("SCHEDULED", null, null, deps, now);
  return { settlementId: batch._id.toString(), status: batch.status };
};

// ---------- responses ----------

export const toTransferResponse = (t: TransferDocument) => ({
  id: t._id.toString(),
  settlementId: t.settlementId.toString(),
  sellerId: t.sellerId.toString(),
  currency: t.currency,
  amountPaise: t.amountPaise,
  rail: t.rail,
  accountId: t.accountId ?? null,
  status: t.status,
  providerTransferId: t.providerTransferId ?? null,
  providerStatus: t.providerStatus ?? null,
  submitAttempts: t.submitAttempts,
  lastError: t.lastError
    ? { code: t.lastError.code ?? null, description: t.lastError.description ?? null }
    : null,
  initiatedAt: iso(t.initiatedAt),
  processedAt: iso(t.processedAt),
  settledAt: iso(t.settledAt),
  failedAt: iso(t.failedAt),
  reversedAt: iso(t.reversedAt),
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

const toSettlementResponse = (s: SettlementDocument) => ({
  id: s._id.toString(),
  key: s.key,
  trigger: s.trigger,
  createdBy: s.createdBy?.toString() ?? null,
  status: s.status,
  minPayoutPaise: s.minPayoutPaise,
  holdDays: s.holdDays,
  cutoffAt: s.cutoffAt.toISOString(),
  totals: s.totals.map((t) => ({
    currency: t.currency,
    amountPaise: t.amountPaise,
    transfers: t.transfers,
  })),
  skipped: s.skipped.map((k) => ({
    sellerId: k.sellerId.toString(),
    currency: k.currency,
    reason: k.reason,
    availablePaise: k.availablePaise,
  })),
  counts: (s.counts ?? {}) as Record<string, number>,
  completedAt: iso(s.completedAt),
  createdAt: s.createdAt.toISOString(),
});

// ---------- admin ----------

export const settlementParamsSchema = z.object({ id: objectIdSchema });
export const sellerParamsSchema = z.object({ sellerId: objectIdSchema });

export const previewSettlement = async (deps: SettlementDeps, now = new Date()) => {
  const { transfers, skipped } = await plan(now, deps);
  return { cutoffAt: now.toISOString(), transfers, skipped };
};

export const runManualSettlement = async (
  user: AuthUser,
  meta: RequestMeta,
  deps: SettlementDeps,
  now = new Date(),
) => getSettlement((await createBatch("MANUAL", user, meta, deps, now))._id.toString());

export const settlementListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(SETTLEMENT_STATUSES).optional(),
});

export const listSettlements = async (query: z.infer<typeof settlementListQuerySchema>) => {
  const filter = query.status ? { status: query.status } : {};
  const [rows, total] = await Promise.all([
    Settlement.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Settlement.countDocuments(filter),
  ]);
  return { settlements: rows.map(toSettlementResponse), total };
};

export const getSettlement = async (id: string) => {
  const settlement = await Settlement.findById(id);
  if (!settlement) throw notFound("Settlement not found");
  const transfers = await Transfer.find({ settlementId: settlement._id }).sort({ _id: 1 });
  return { ...toSettlementResponse(settlement), transfers: transfers.map(toTransferResponse) };
};

export const transferListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(TRANSFER_STATUSES).optional(),
  sellerId: objectIdSchema.optional(),
  settlementId: objectIdSchema.optional(),
});

const pageTransfers = async (
  filter: Record<string, unknown>,
  query: { page: number; limit: number },
) => {
  const [rows, total] = await Promise.all([
    Transfer.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Transfer.countDocuments(filter),
  ]);
  return { transfers: rows.map(toTransferResponse), total };
};

export const listTransfers = (query: z.infer<typeof transferListQuerySchema>) =>
  pageTransfers(
    {
      ...(query.status ? { status: query.status } : {}),
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      ...(query.settlementId ? { settlementId: query.settlementId } : {}),
    },
    query,
  );

const loadTransfer = async (id: string) => {
  const transfer = await Transfer.findById(id);
  if (!transfer) throw notFound("Transfer not found");
  return transfer;
};

export const getTransfer = async (id: string) => toTransferResponse(await loadTransfer(id));

// POST /settlements/transfers/:id/sync: ask the rail now
export const syncTransferNow = async (id: string, deps: SettlementDeps) => {
  try {
    return toTransferResponse(await syncTransfer(await loadTransfer(id), deps));
  } catch (error) {
    if (isProviderError(error)) {
      throw createAppError(
        "SERVICE_UNAVAILABLE",
        "The payout rail is not answering",
        undefined,
        error,
      );
    }
    throw error;
  }
};

// a transfer that was never sent can be cancelled; the money stays owed and
// goes in a later batch
export const cancelTransfer = async (user: AuthUser, id: string, meta: RequestMeta) => {
  const transfer = await loadTransfer(id);
  if (transfer.status !== "CALCULATED")
    throw conflict("Only a transfer not yet sent can be cancelled");
  const moved = await moveTransfer(
    transfer,
    "FAILED",
    {
      failedAt: new Date(),
      openKey: null,
      lastError: { code: "CANCELLED", description: "Cancelled by an admin" },
    },
    null,
  );
  if (!moved) throw conflict("This transfer was already sent");
  await recordAudit({
    actorId: user.id,
    action: "settlement.transfer_cancelled",
    targetType: "Transfer",
    targetId: id,
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return toTransferResponse(moved);
};

const loadSeller = async (sellerId: string) => {
  const seller = await Seller.findById(sellerId);
  if (!seller) throw notFound("Seller not found");
  return seller;
};

// pending / available / held / in transit per currency
const earningsOf = async (sellerId: mongoose.Types.ObjectId, deps: SettlementDeps, now: Date) => {
  const seller = await Seller.findById(sellerId).lean();
  const onHold = Boolean(seller?.payoutHold);
  const [rows, paid] = await Promise.all([
    loadEarnings(sellerId),
    LedgerEntry.aggregate<{ _id: { currency: CurrencyCode; kind: JournalKind }; total: number }>([
      {
        $match: {
          sellerId,
          accountCode: "SELLER_PAYABLE",
          kind: { $in: ["PAYOUT_PROCESSED", "PAYOUT_REVERSED"] },
        },
      },
      {
        $group: { _id: { currency: "$currency", kind: "$kind" }, total: { $sum: "$amountPaise" } },
      },
    ]),
  ]);
  return rows
    .map((r) => {
      const sum = (kind: JournalKind) =>
        paid.find((p) => p._id.currency === r.currency && p._id.kind === kind)?.total ?? 0;
      return {
        currency: r.currency,
        ...breakdown(r, onHold, now, deps),
        // what actually reached the seller's account (processed, less reversed)
        paidOutPaise: sum("PAYOUT_PROCESSED") - sum("PAYOUT_REVERSED"),
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));
};

export const getSellerPayouts = async (
  sellerId: string,
  deps: SettlementDeps,
  now = new Date(),
) => {
  const seller = await loadSeller(sellerId);
  return {
    sellerId,
    routeAccountId: seller.routeAccountId ?? null,
    payoutHold: seller.payoutHold
      ? {
          reason: seller.payoutHold.reason,
          by: seller.payoutHold.by.toString(),
          at: seller.payoutHold.at.toISOString(),
        }
      : null,
    earnings: await earningsOf(seller._id, deps, now),
  };
};

export const payoutAccountSchema = z.object({
  // razorpay linked account id; null removes it
  routeAccountId: z
    .string()
    .regex(/^acc_[A-Za-z0-9]{8,32}$/, "Must be a Razorpay linked account id (acc_...)")
    .nullable(),
});

export const setPayoutAccount = async (
  user: AuthUser,
  sellerId: string,
  input: z.infer<typeof payoutAccountSchema>,
  meta: RequestMeta,
  deps: SettlementDeps,
) => {
  const seller = await loadSeller(sellerId);
  const before = seller.routeAccountId ?? null;
  seller.routeAccountId = input.routeAccountId;
  await seller.save();
  await recordAudit({
    actorId: user.id,
    action: "settlement.payout_account_changed",
    targetType: "Seller",
    targetId: sellerId,
    metadata: { before, after: input.routeAccountId },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return getSellerPayouts(sellerId, deps);
};

export const payoutHoldSchema = z.object({
  reason: z.string().trim().min(5).max(SETTLEMENT_LIMITS.HOLD_REASON_MAX_LENGTH),
});

// earnings keep accruing; no batch pays this seller until released.
// a transfer already sent is not pulled back.
export const holdPayouts = async (
  user: AuthUser,
  sellerId: string,
  input: z.infer<typeof payoutHoldSchema>,
  meta: RequestMeta,
  deps: SettlementDeps,
) => {
  const seller = await loadSeller(sellerId);
  seller.payoutHold = {
    reason: input.reason,
    by: new mongoose.Types.ObjectId(user.id),
    at: new Date(),
  };
  await seller.save();
  await recordAudit({
    actorId: user.id,
    action: "settlement.payouts_held",
    targetType: "Seller",
    targetId: sellerId,
    metadata: { reason: input.reason },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return getSellerPayouts(sellerId, deps);
};

export const releasePayouts = async (
  user: AuthUser,
  sellerId: string,
  meta: RequestMeta,
  deps: SettlementDeps,
) => {
  const seller = await loadSeller(sellerId);
  if (!seller.payoutHold) throw conflict("Payouts are not on hold for this seller");
  seller.payoutHold = null;
  await seller.save();
  await recordAudit({
    actorId: user.id,
    action: "settlement.payouts_released",
    targetType: "Seller",
    targetId: sellerId,
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return getSellerPayouts(sellerId, deps);
};

// ---------- seller ----------

const mySellerId = async (user: AuthUser) => {
  const seller = await Seller.findOne({ userId: user.id }).lean();
  return seller?._id ?? null;
};

// for GET /earnings: the payout side of each currency
export const getMyPayoutBreakdown = async (
  user: AuthUser,
  deps: SettlementDeps,
  now = new Date(),
) => {
  const sellerId = await mySellerId(user);
  return sellerId ? earningsOf(sellerId, deps, now) : [];
};

export const myTransfersQuerySchema = paginationQuerySchema.extend({
  status: z.enum(TRANSFER_STATUSES).optional(),
});

// the seller's own payouts; the fixed filter goes last
export const listMyTransfers = async (
  user: AuthUser,
  query: z.infer<typeof myTransfersQuerySchema>,
) => {
  const sellerId = await mySellerId(user);
  if (!sellerId) throw notFound("Seller profile not found");
  return pageTransfers({ ...(query.status ? { status: query.status } : {}), sellerId }, query);
};
