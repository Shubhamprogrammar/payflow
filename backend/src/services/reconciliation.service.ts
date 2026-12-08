import mongoose from "mongoose";
import { z } from "zod";
import {
  PAYMENT_PROVIDERS,
  RECONCILIATION_ISSUES,
  RECONCILIATION_ITEM_STATUSES,
  RECONCILIATION_KINDS,
  RECONCILIATION_LIMITS,
  SETTLEMENT_LIMITS,
  type CurrencyCode,
} from "../config/constants.js";
import { LedgerJournal } from "../models/ledger-journal.model.js";
import { PaymentAttempt } from "../models/payment-attempt.model.js";
import { Payment } from "../models/payment.model.js";
import {
  ReconciliationItem,
  type ReconciliationItemDocument,
} from "../models/reconciliation-item.model.js";
import { ReconciliationRun } from "../models/reconciliation-run.model.js";
import { Refund } from "../models/refund.model.js";
import { Transfer } from "../models/transfer.model.js";
import { conflict, isDuplicateKeyError, notFound } from "../utils/errors.js";
import {
  compareRecords,
  type Finding,
  type InternalRecord,
  type ProviderRecord,
  type RecordState,
} from "../utils/reconciliation.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import { bookMissingFee, publishOutbox } from "./ledger.service.js";
import { reconcilePayment } from "./payment.service.js";
import type {
  ProviderPayment,
  ProviderRefund,
  ProviderSettlementItem,
  ProviderTransfer,
} from "./providers/payment-provider.js";
import { syncRefundNow } from "./refund.service.js";
import { syncTransfer, type SettlementDeps } from "./settlement.service.js";

// compares our payments, refunds and transfers with what the providers and the
// payout rail hold, for one time window, and files every difference as an item
// for an admin: missing on either side, duplicated, wrong amount or status,
// stuck, unmatched, a fee the ledger lacks, money without a journal.
// read-only towards providers; "reprocess" reuses the normal sync code.

const DAY_MS = 86_400_000;
const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

type FindingWithProvider = Finding & { provider: string };

const paymentState = (status: ProviderPayment["status"]): RecordState =>
  status === "CAPTURED" || status === "REFUNDED" ? "DONE" : "FAILED";

const refundState = (status: ProviderRefund["status"]): RecordState =>
  status === "PROCESSED" ? "DONE" : status;

const transferState = (status: ProviderTransfer["status"]): RecordState => {
  if (status === "PROCESSED") return "DONE";
  return status === "PENDING" ? "PENDING" : "FAILED";
};

// journal keys that exist, out of the ones asked for
const existingKeys = async (keys: string[]) =>
  new Set(
    (await LedgerJournal.find({ key: mongoose.trusted({ $in: keys }) }, { key: 1 }).lean()).map(
      (j) => j.key,
    ),
  );

// ---------- gathering ----------

interface Gathered {
  findings: FindingWithProvider[];
  checked: Record<string, number>;
  errors: string[];
}

const run = async (from: Date, to: Date, deps: SettlementDeps, now: Date): Promise<Gathered> => {
  const findings: FindingWithProvider[] = [];
  const checked: Record<string, number> = {};
  const errors = new Set<string>();
  const window = mongoose.trusted({ $gte: from, $lt: to });
  const options = { now, delayedAfterMs: SETTLEMENT_LIMITS.DELAYED_AFTER_MS };
  const add = (provider: string, list: Finding[]) =>
    findings.push(...list.map((f) => ({ ...f, provider })));
  const ask = async <T>(provider: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      errors.add(`${provider}: ${error instanceof Error ? error.message : "no answer"}`);
      return null;
    }
  };

  for (const name of PAYMENT_PROVIDERS) {
    const provider = deps.providers.get(name);
    const [payments, late, refunds] = await Promise.all([
      Payment.find({
        capturedAt: window,
        capturedProviderPaymentId: mongoose.trusted({ $ne: null }),
      }),
      PaymentAttempt.find({ provider: name, refundRequired: true, updatedAt: window }).lean(),
      Refund.find({
        provider: name,
        createdAt: window,
        status: mongoose.trusted({ $in: ["PROCESSING", "SUCCEEDED", "FAILED"] }),
      }).lean(),
    ]);
    const ours = payments.filter((p) => p.provider === name);
    if (!provider) {
      if (ours.length + late.length + refunds.length > 0) {
        errors.add(`${name}: not configured, ${ours.length} payments not checked`);
      }
      continue;
    }

    // the provider's settlement report: payments, refunds and their fees
    const report = (await ask(name, () => provider.fetchSettlementItems(from, to))) ?? [];

    // ---- payments ----
    const ppIds = [
      ...ours.flatMap((p) => (p.capturedProviderPaymentId ? [p.capturedProviderPaymentId] : [])),
      ...late.map((a) => a.providerPaymentId),
    ];
    const fees = new Map(
      (
        await LedgerJournal.find({
          kind: "GATEWAY_FEE",
          sourceId: mongoose.trusted({ $in: ppIds }),
        }).lean()
      ).map((j) => [j.sourceId, j.totalPaise]),
    );
    const journals = await existingKeys([
      ...ours.map((p) => `CAPTURE:${p._id.toString()}`),
      ...late.map((a) => `LATE_PAYMENT:${a.providerPaymentId}`),
    ]);
    const internalPayments: InternalRecord[] = [
      ...ours.map((p) => ({
        id: p._id.toString(),
        providerId: p.capturedProviderPaymentId ?? null,
        amountPaise: p.amountPaise,
        currency: p.currency,
        state: "DONE" as const,
        since: p.capturedAt ?? p.updatedAt,
        feePaise: fees.get(p.capturedProviderPaymentId ?? "") ?? null,
        journaled: journals.has(`CAPTURE:${p._id.toString()}`),
      })),
      // money captured that we owe back: ours too
      ...late.map((a) => ({
        id: a.paymentId.toString(),
        providerId: a.providerPaymentId,
        amountPaise: a.amountPaise,
        currency: a.currency,
        state: "DONE" as const,
        since: a.updatedAt,
        feePaise: fees.get(a.providerPaymentId) ?? null,
        journaled: journals.has(`LATE_PAYMENT:${a.providerPaymentId}`),
      })),
    ];
    // every try on every order of our payments: a second capture is a duplicate
    const providerPayments: ProviderRecord[] = [];
    for (const p of ours) {
      for (const order of p.providerOrders.filter((o) => o.provider === name)) {
        const tries = await ask(name, () => provider.fetchOrderPayments(order.orderId));
        for (const t of tries ?? []) {
          providerPayments.push({
            providerId: t.id,
            amountPaise: t.amountPaise,
            currency: t.currency,
            state: paymentState(t.status),
            feePaise: t.feePaise,
            groupId: p._id.toString(),
          });
        }
      }
    }
    const reportPayments = report.filter((i) => i.type === "PAYMENT");
    providerPayments.push(
      ...(await unknownOnly(reportPayments, ppIds, "PAYMENT")).map(reportRecord),
    );
    // report lines for payments we know (outside the window) are not news
    for (const item of reportPayments) {
      if (ppIds.includes(item.entityId)) {
        providerPayments.push({ ...reportRecord(item), groupId: null });
      }
    }
    checked.PAYMENT = (checked.PAYMENT ?? 0) + internalPayments.length;
    add(
      name,
      compareRecords("PAYMENT", internalPayments, mergeById(providerPayments), {
        ...options,
        checkFees: true,
      }),
    );

    // ---- refunds ----
    const refundJournals = await existingKeys(
      refunds.map(
        (r) => `${r.kind === "ORDER" ? "ORDER_REFUND" : "RECOVERY_REFUND"}:${r._id.toString()}`,
      ),
    );
    const internalRefunds: InternalRecord[] = refunds.map((r) => ({
      id: r._id.toString(),
      providerId: r.providerRefundId ?? null,
      amountPaise: r.amountPaise,
      currency: r.currency,
      state: r.status === "SUCCEEDED" ? "DONE" : r.status === "FAILED" ? "FAILED" : "PENDING",
      since: r.succeededAt ?? r.failedAt ?? r.lastSubmittedAt ?? r.createdAt,
      journaled:
        r.status !== "SUCCEEDED" ||
        refundJournals.has(
          `${r.kind === "ORDER" ? "ORDER_REFUND" : "RECOVERY_REFUND"}:${r._id.toString()}`,
        ),
    }));
    const currencyOf = new Map(refunds.map((r) => [r.providerPaymentId, r.currency]));
    const providerRefunds: ProviderRecord[] = [];
    for (const paymentId of new Set(refunds.map((r) => r.providerPaymentId))) {
      for (const pr of (await ask(name, () => provider.fetchPaymentRefunds(paymentId))) ?? []) {
        providerRefunds.push({
          providerId: pr.id,
          amountPaise: pr.amountPaise,
          currency: currencyOf.get(paymentId) ?? "INR",
          state: refundState(pr.status),
        });
      }
    }
    const refundIds = refunds.flatMap((r) => (r.providerRefundId ? [r.providerRefundId] : []));
    providerRefunds.push(
      ...(
        await unknownOnly(
          report.filter((i) => i.type === "REFUND"),
          refundIds,
          "REFUND",
        )
      ).map(reportRecord),
    );
    checked.REFUND = (checked.REFUND ?? 0) + internalRefunds.length;
    add(name, compareRecords("REFUND", internalRefunds, mergeById(providerRefunds), options));

    // ---- the gateway settling to us ----
    const delayedBefore =
      now.getTime() - RECONCILIATION_LIMITS.SETTLEMENT_DELAYED_AFTER_DAYS * DAY_MS;
    for (const item of report) {
      if (item.settled || item.type === "OTHER" || item.createdAt.getTime() > delayedBefore) {
        continue;
      }
      findings.push({
        provider: name,
        kind: "SETTLEMENT",
        issue: "DELAYED",
        internalId: null,
        providerId: item.entityId,
        internalAmountPaise: null,
        providerAmountPaise: item.amountPaise,
        internalState: null,
        providerState: "PENDING",
        currency: item.currency,
        providerFeePaise: item.feePaise,
        detail: `Not settled to us after ${RECONCILIATION_LIMITS.SETTLEMENT_DELAYED_AFTER_DAYS} days`,
      });
    }
    checked.SETTLEMENT = (checked.SETTLEMENT ?? 0) + report.length;
  }

  // ---- payouts, per rail ----
  const transfers = await Transfer.find({ createdAt: window }).lean();
  for (const rail of ["SIMULATOR", "RAZORPAY_ROUTE"] as const) {
    const ours = transfers.filter((t) => t.rail === rail);
    const label = rail === "SIMULATOR" ? "SIMULATOR" : "RAZORPAY";
    const listing =
      rail === "SIMULATOR"
        ? deps.simulator.listTransfers
        : deps.providers.get("RAZORPAY")?.listTransfers;
    if (!listing) {
      if (ours.length > 0) errors.add("RAZORPAY: not configured, route transfers not checked");
      continue;
    }
    // a transfer made in the window can reach the rail a little later
    const theirs =
      (await ask(label, () => listing(from, new Date(to.getTime() + 3_600_000)))) ?? [];
    if (ours.length === 0 && theirs.length === 0) continue;
    const processed = await existingKeys(ours.map((t) => `PAYOUT_PROCESSED:${t._id.toString()}`));
    const internal: InternalRecord[] = ours.map((t) => {
      let state: RecordState = "PENDING";
      if (t.status === "PROCESSED" || t.status === "SETTLED") state = "DONE";
      else if (t.status === "FAILED" || t.status === "REVERSED") state = "FAILED";
      return {
        id: t._id.toString(),
        providerId: t.providerTransferId ?? null,
        amountPaise: t.amountPaise,
        currency: t.currency,
        state,
        since: t.initiatedAt ?? t.createdAt,
        journaled: state !== "DONE" || processed.has(`PAYOUT_PROCESSED:${t._id.toString()}`),
      };
    });
    const known = new Set(
      (
        await Transfer.find(
          { providerTransferId: mongoose.trusted({ $in: theirs.map((t) => t.id) }) },
          { providerTransferId: 1 },
        ).lean()
      ).map((t) => t.providerTransferId),
    );
    const ids = new Set(internal.map((i) => i.providerId));
    const provider: ProviderRecord[] = theirs
      .filter((t) => ids.has(t.id) || !known.has(t.id))
      .map((t) => ({
        providerId: t.id,
        amountPaise: t.amountPaise,
        currency: t.currency,
        state: transferState(t.status),
      }));
    checked.TRANSFER = (checked.TRANSFER ?? 0) + internal.length;
    add(label, compareRecords("TRANSFER", internal, provider, options));
  }

  return { findings, checked, errors: [...errors] };
};

const reportRecord = (item: ProviderSettlementItem): ProviderRecord => ({
  providerId: item.entityId,
  amountPaise: item.amountPaise,
  currency: item.currency,
  // in the report = the money moved
  state: "DONE",
  feePaise: item.feePaise,
});

// the same id from the api and the report: the api's view wins, the report's fee fills in
const mergeById = (records: ProviderRecord[]) => {
  const out = new Map<string, ProviderRecord>();
  for (const r of records) {
    const prev = out.get(r.providerId);
    out.set(
      r.providerId,
      prev
        ? {
            ...r,
            ...prev,
            feePaise: prev.feePaise ?? r.feePaise ?? null,
            groupId: prev.groupId ?? r.groupId ?? null,
          }
        : r,
    );
  }
  return [...out.values()];
};

// report lines that match nothing in the window and nothing we know at all
// (records just outside the window are ours, not "missing")
const unknownOnly = async (
  items: ProviderSettlementItem[],
  inWindow: string[],
  type: "PAYMENT" | "REFUND",
) => {
  const outside = items.filter((i) => !inWindow.includes(i.entityId)).map((i) => i.entityId);
  if (outside.length === 0) return [];
  const ids = mongoose.trusted({ $in: outside });
  const known =
    type === "PAYMENT"
      ? [
          ...(await Payment.find({ capturedProviderPaymentId: ids }).lean()).map(
            (p) => p.capturedProviderPaymentId,
          ),
          ...(await PaymentAttempt.find({ providerPaymentId: ids }).lean()).map(
            (a) => a.providerPaymentId,
          ),
        ]
      : (await Refund.find({ providerRefundId: ids }).lean()).map((r) => r.providerRefundId);
  const knownSet = new Set(known);
  return items.filter((i) => !inWindow.includes(i.entityId) && !knownSet.has(i.entityId));
};

// ---------- runs ----------

export const runWindowSchema = z
  .object({ from: z.coerce.date(), to: z.coerce.date() })
  .refine((w) => w.to > w.from, { error: "to must be after from", path: ["to"] })
  .refine(
    (w) => w.to.getTime() - w.from.getTime() <= RECONCILIATION_LIMITS.MAX_WINDOW_DAYS * DAY_MS,
    {
      error: `At most ${RECONCILIATION_LIMITS.MAX_WINDOW_DAYS} days per run`,
      path: ["to"],
    },
  );

type RunRow = InstanceType<typeof ReconciliationRun>;

const toRunResponse = (r: RunRow) => ({
  id: r._id.toString(),
  from: r.from.toISOString(),
  to: r.to.toISOString(),
  trigger: r.trigger,
  triggeredBy: r.triggeredBy?.toString() ?? null,
  status: r.status,
  checked: (r.checked ?? {}) as Record<string, number>,
  issues: (r.issues ?? {}) as Record<string, number>,
  errors: r.failures,
  startedAt: r.startedAt.toISOString(),
  finishedAt: iso(r.finishedAt),
});

// runs one reconciliation to the end. one at a time: a second one gets 409.
export const runReconciliation = async (
  window: { from: Date; to: Date },
  trigger: "SCHEDULED" | "MANUAL",
  user: AuthUser | null,
  deps: SettlementDeps,
  now = new Date(),
  meta: RequestMeta | null = null,
) => {
  // a run left RUNNING by a crashed process would block every later one
  await ReconciliationRun.updateMany(
    {
      status: "RUNNING",
      startedAt: mongoose.trusted({
        $lt: new Date(now.getTime() - RECONCILIATION_LIMITS.STALE_RUN_MS),
      }),
    },
    { $set: { status: "FAILED", finishedAt: now, failures: ["Stopped: the process ended"] } },
  );
  let runRow: RunRow;
  try {
    runRow = await ReconciliationRun.create({
      ...window,
      trigger,
      triggeredBy: user?.id ?? null,
      status: "RUNNING",
      startedAt: now,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) throw conflict("A reconciliation is already running");
    throw error;
  }

  try {
    const { findings, checked, errors } = await run(window.from, window.to, deps, now);
    await ReconciliationItem.insertMany(findings.map((f) => ({ ...f, runId: runRow._id })));
    const issues: Record<string, number> = {};
    for (const f of findings) issues[f.issue] = (issues[f.issue] ?? 0) + 1;
    runRow.set({ status: "COMPLETED", checked, issues, failures: errors, finishedAt: new Date() });
    await runRow.save();
  } catch (error) {
    deps.logger.error({ err: error, runId: runRow._id }, "Reconciliation run failed");
    runRow.set({
      status: "FAILED",
      failures: [error instanceof Error ? error.message : "failed"],
      finishedAt: new Date(),
    });
    await runRow.save();
  }
  if (user) {
    await recordAudit({
      actorId: user.id,
      action: "reconciliation.run",
      targetType: "ReconciliationRun",
      targetId: runRow._id.toString(),
      metadata: { from: window.from.toISOString(), to: window.to.toISOString() },
      ip: meta?.ip ?? null,
      requestId: meta?.requestId ?? null,
    });
  }
  return toRunResponse(runRow);
};

// the daily job: the last 25 hours (an hour of overlap so nothing falls between runs)
export const runScheduledReconciliation = (deps: SettlementDeps, now = new Date()) =>
  runReconciliation(
    { from: new Date(now.getTime() - 25 * 3_600_000), to: now },
    "SCHEDULED",
    null,
    deps,
    now,
  );

export const reconciliationParamsSchema = z.object({ id: objectIdSchema });

export const runListQuerySchema = paginationQuerySchema;

export const listRuns = async (query: z.infer<typeof runListQuerySchema>) => {
  const [rows, total] = await Promise.all([
    ReconciliationRun.find()
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    ReconciliationRun.countDocuments(),
  ]);
  return { runs: rows.map(toRunResponse), total };
};

export const getRun = async (id: string) => {
  const r = await ReconciliationRun.findById(id);
  if (!r) throw notFound("Reconciliation run not found");
  return toRunResponse(r);
};

// ---------- items ----------

const toItemResponse = (i: ReconciliationItemDocument) => ({
  id: i._id.toString(),
  runId: i.runId.toString(),
  kind: i.kind,
  issue: i.issue,
  provider: i.provider,
  internalId: i.internalId ?? null,
  providerId: i.providerId ?? null,
  internalAmountPaise: i.internalAmountPaise ?? null,
  providerAmountPaise: i.providerAmountPaise ?? null,
  internalState: i.internalState ?? null,
  providerState: i.providerState ?? null,
  currency: i.currency ?? null,
  providerFeePaise: i.providerFeePaise ?? null,
  detail: i.detail,
  status: i.status,
  reprocessedAt: iso(i.reprocessedAt),
  reprocessResult: i.reprocessResult ?? null,
  resolvedBy: i.resolvedBy?.toString() ?? null,
  resolvedAt: iso(i.resolvedAt),
  note: i.note ?? null,
  createdAt: i.createdAt.toISOString(),
});

export const itemListQuerySchema = paginationQuerySchema.extend({
  runId: objectIdSchema.optional(),
  status: z.enum(RECONCILIATION_ITEM_STATUSES).optional(),
  kind: z.enum(RECONCILIATION_KINDS).optional(),
  issue: z.enum(RECONCILIATION_ISSUES).optional(),
  provider: z.string().trim().min(1).max(20).optional(),
});

export const listItems = async (query: z.infer<typeof itemListQuerySchema>) => {
  const filter = {
    ...(query.runId ? { runId: query.runId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.issue ? { issue: query.issue } : {}),
    ...(query.provider ? { provider: query.provider } : {}),
  };
  const [rows, total] = await Promise.all([
    ReconciliationItem.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    ReconciliationItem.countDocuments(filter),
  ]);
  return { items: rows.map(toItemResponse), total };
};

const loadOpenItem = async (id: string) => {
  const item = await ReconciliationItem.findById(id);
  if (!item) throw notFound("Reconciliation item not found");
  if (item.status !== "OPEN") throw conflict("This item is already closed");
  return item;
};

const needsPerson = () =>
  conflict(
    "This needs manual investigation: check it at the provider, then resolve it with a note",
  );

// runs the normal, idempotent fix for the item's record: reconcile the payment,
// sync the refund or transfer, book a fee the ledger lacks, post waiting journals.
// it never invents money: anything only a person can judge is refused.
const reprocessOne = async (item: ReconciliationItemDocument, deps: SettlementDeps) => {
  const kind = item.kind;
  if (item.issue === "MISSING_JOURNAL") {
    const done = await publishOutbox();
    return `Outbox published: ${done.journals} journals posted, ${done.failed} failed`;
  }
  if (kind === "PAYMENT" && item.issue === "FEE_MISMATCH") {
    if (!item.providerId || item.providerFeePaise == null || !item.currency) throw needsPerson();
    const booked = await bookMissingFee(
      item.providerId,
      item.currency as CurrencyCode,
      item.providerFeePaise,
    );
    if (booked?.created) return `Fee ${item.providerFeePaise} booked`;
    // already there: fine if it is the same fee (a second click), not if it differs
    const existing = await LedgerJournal.findOne({ key: `GATEWAY_FEE:${item.providerId}` }).lean();
    if (existing?.totalPaise === item.providerFeePaise) {
      return `Fee ${item.providerFeePaise} already booked`;
    }
    throw conflict("The ledger already has a different fee: correct it with a ledger adjustment");
  }
  if (!item.internalId) throw needsPerson();
  if (kind === "PAYMENT") {
    const payment = await Payment.findById(item.internalId);
    if (!payment) throw needsPerson();
    const { payment: after } = await reconcilePayment(payment, deps);
    return `Payment reconciled: ${after.status}`;
  }
  if (kind === "REFUND") {
    const refund = await syncRefundNow(item.internalId, deps);
    return `Refund synced: ${refund.status}`;
  }
  if (kind === "TRANSFER") {
    const transfer = await Transfer.findById(item.internalId);
    if (!transfer) throw needsPerson();
    const synced = await syncTransfer(transfer, deps);
    return `Transfer synced: ${synced.status}`;
  }
  throw needsPerson();
};

export const reprocessItem = async (
  user: AuthUser,
  id: string,
  meta: RequestMeta,
  deps: SettlementDeps,
) => {
  const item = await loadOpenItem(id);
  const result = await reprocessOne(item, deps);
  item.set({ reprocessedAt: new Date(), reprocessResult: result });
  await item.save();
  await recordAudit({
    actorId: user.id,
    action: "reconciliation.reprocessed",
    targetType: "ReconciliationItem",
    targetId: id,
    metadata: { kind: item.kind, issue: item.issue, result },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return toItemResponse(item);
};

export const resolveItemSchema = z.object({
  status: z.enum(["RESOLVED", "IGNORED"]),
  note: z.string().trim().min(5).max(RECONCILIATION_LIMITS.NOTE_MAX_LENGTH),
});

export const resolveItem = async (
  user: AuthUser,
  id: string,
  input: z.infer<typeof resolveItemSchema>,
  meta: RequestMeta,
) => {
  const item = await loadOpenItem(id);
  const closed = await ReconciliationItem.findOneAndUpdate(
    { _id: item._id, status: "OPEN" },
    {
      $set: {
        status: input.status,
        note: input.note,
        resolvedBy: user.id,
        resolvedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  if (!closed) throw conflict("This item is already closed");
  await recordAudit({
    actorId: user.id,
    action: `reconciliation.${input.status.toLowerCase()}`,
    targetType: "ReconciliationItem",
    targetId: id,
    metadata: { note: input.note },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return toItemResponse(closed);
};
