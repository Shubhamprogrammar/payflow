import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import {
  hasPermission,
  MAX_AMOUNT_MINOR,
  REFUND_KINDS,
  REFUND_LIMITS,
  REFUND_REASONS,
  REFUND_STATUSES,
} from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import { DownloadGrant } from "../models/download-grant.model.js";
import { Order, type OrderDocument } from "../models/order.model.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { PaymentAttempt } from "../models/payment-attempt.model.js";
import { Payment } from "../models/payment.model.js";
import { Product } from "../models/product.model.js";
import { Refund, type RefundDocument } from "../models/refund.model.js";
import { Seller } from "../models/seller.model.js";
import { conflict, forbidden, isDuplicateKeyError, notFound } from "../utils/errors.js";
import { statusesThatCanBecome } from "../utils/payment-state.js";
import { splitRefund } from "../utils/refund-split.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import type { PaymentDeps } from "./payment-provider.service.js";
import { askProvider } from "./payment.service.js";
import { isProviderError, type ProviderRefund } from "./providers/payment-provider.js";

// the refund engine.
//
// 1. a customer asks (REQUESTED), or an admin refunds directly (APPROVED). the
//    amount is reserved on the order in the same transaction, with a conditional
//    $inc: pending + refunded can never pass what the order cost, even with many
//    requests at once.
// 2. the store's seller or an admin approves (or rejects, which frees the amount).
// 3. we ask the provider to refund (PROCESSING), with our refund id as the receipt.
// 4. the provider's answer, a webhook or the refund job moves it to SUCCEEDED
//    (order, payment, downloads and stock updated in one transaction) or FAILED
//    (amount freed; an admin may retry).
//
// "no answer" from the provider is never read as failed: the refund stays
// PROCESSING and is checked again. before sending it again we list the
// payment's refunds at the provider and look for our receipt, so a refund whose
// reply was lost is found instead of being paid twice.

// ---------- input ----------

// PAYMENT_RECOVERY is only set by the system
const reasonSchema = z.enum(REFUND_REASONS).exclude(["PAYMENT_RECOVERY", "BOOKING_CANCELLED"]);
const noteSchema = z.string().trim().min(1).max(REFUND_LIMITS.NOTE_MAX_LENGTH);

export const requestRefundSchema = z.object({
  orderId: objectIdSchema,
  // leave out to refund everything that is left
  amountPaise: z
    .number()
    .int("Amount must be a whole number of paise")
    .min(REFUND_LIMITS.MIN_AMOUNT_PAISE, "Refunds start at 1.00")
    .max(MAX_AMOUNT_MINOR)
    .optional(),
  reason: reasonSchema,
  note: noteSchema.optional(),
});

export const approveRefundSchema = z.object({ note: noteSchema.optional() });
export const rejectRefundSchema = z.object({ note: noteSchema });
export const refundParamsSchema = z.object({ id: objectIdSchema });

export const refundListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(REFUND_STATUSES).optional(),
  kind: z.enum(REFUND_KINDS).optional(),
  orderId: objectIdSchema.optional(),
  paymentId: objectIdSchema.optional(),
});

// ---------- what we send back ----------

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

export const toRefundResponse = (refund: RefundDocument) => ({
  id: refund._id.toString(),
  kind: refund.kind,
  orderId: refund.orderId?.toString() ?? null,
  paymentId: refund.paymentId.toString(),
  checkoutId: refund.checkoutId.toString(),
  storeId: refund.storeId?.toString() ?? null,
  amountPaise: refund.amountPaise,
  currency: refund.currency,
  reason: refund.reason,
  note: refund.note ?? null,
  status: refund.status,
  decisionNote: refund.decisionNote ?? null,
  decidedAt: iso(refund.decidedAt),
  succeededAt: iso(refund.succeededAt),
  failedAt: iso(refund.failedAt),
  createdAt: refund.createdAt.toISOString(),
  updatedAt: refund.updatedAt.toISOString(),
});

// the seller sees what the refund costs them
const toSellerRefund = (refund: RefundDocument) => ({
  ...toRefundResponse(refund),
  customerId: refund.customerId.toString(),
  commissionReversalPaise: refund.commissionReversalPaise ?? null,
  taxReversalPaise: refund.taxReversalPaise ?? null,
  sellerAdjustmentPaise: refund.sellerAdjustmentPaise ?? null,
});

export const toAdminRefund = (refund: RefundDocument) => ({
  ...toSellerRefund(refund),
  sellerId: refund.sellerId?.toString() ?? null,
  attemptId: refund.attemptId?.toString() ?? null,
  provider: refund.provider,
  providerPaymentId: refund.providerPaymentId,
  providerRefundId: refund.providerRefundId ?? null,
  providerStatus: refund.providerStatus ?? null,
  requestedBy: refund.requestedBy?.toString() ?? null,
  decidedBy: refund.decidedBy?.toString() ?? null,
  submitAttempts: refund.submitAttempts,
  lastSubmittedAt: iso(refund.lastSubmittedAt),
  lastSyncedAt: iso(refund.lastSyncedAt),
  lastError: refund.lastError
    ? { code: refund.lastError.code ?? null, description: refund.lastError.description ?? null }
    : null,
});

// ---------- small helpers ----------

const outbox = (
  type: string,
  refund: RefundDocument,
  payload: Record<string, unknown>,
  session: ClientSession,
) =>
  OutboxEvent.create(
    [
      {
        type,
        aggregateType: "Refund",
        aggregateId: refund._id.toString(),
        payload: {
          kind: refund.kind,
          paymentId: refund.paymentId.toString(),
          orderId: refund.orderId?.toString() ?? null,
          sellerId: refund.sellerId?.toString() ?? null,
          amountPaise: refund.amountPaise,
          currency: refund.currency,
          ...payload,
        },
      },
    ],
    { session },
  );

const isAdmin = (user: AuthUser) => hasPermission(user.role, "refunds:manage");

// what is still free to refund on an order
export const refundableLeft = (order: OrderDocument) =>
  order.totals.totalPaise - order.refundPendingPaise - order.refundedPaise;

// gives back a reserved amount (rejected, cancelled or failed refund)
const releaseReservation = (refund: RefundDocument, session: ClientSession) =>
  refund.kind === "ORDER"
    ? Order.updateOne(
        {
          _id: refund.orderId,
          refundPendingPaise: mongoose.trusted({ $gte: refund.amountPaise }),
        },
        { $inc: { refundPendingPaise: -refund.amountPaise } },
        { session },
      )
    : Promise.resolve();

// reserves `amount` on the order, or fails if it would refund more than was paid
const reserve = async (orderId: unknown, amount: number, session: ClientSession) => {
  const reserved = await Order.updateOne(
    {
      _id: orderId,
      status: mongoose.trusted({ $in: ["PAID", "PARTIALLY_REFUNDED"] }),
      $expr: mongoose.trusted({
        $lte: [{ $add: ["$refundPendingPaise", "$refundedPaise", amount] }, "$totals.totalPaise"],
      }),
    },
    { $inc: { refundPendingPaise: amount } },
    { session },
  );
  if (reserved.modifiedCount !== 1) {
    throw conflict("This is more than what is left to refund on this order");
  }
};

const sellerIdOf = async (userId: string) => (await Seller.findOne({ userId }))?._id ?? null;

// an admin may decide any refund; a seller only those on their own orders, and
// never one they asked for themselves (sellers can shop too)
const loadForReview = async (actor: AuthUser, refundId: string) => {
  const refund = await Refund.findById(refundId);
  if (!refund) throw notFound("Refund not found");
  if (isAdmin(actor)) return refund;
  const sellerId = await sellerIdOf(actor.id);
  if (!sellerId || !refund.sellerId?.equals(sellerId)) throw notFound("Refund not found");
  if (refund.requestedBy?.toString() === actor.id) {
    throw forbidden("You cannot decide your own refund request");
  }
  return refund;
};

// ---------- 1. creating ----------

const createOrderRefund = async (
  order: OrderDocument,
  input: z.infer<typeof requestRefundSchema>,
  by: AuthUser,
  approved: boolean,
  meta: RequestMeta | null,
) => {
  const payment = await Payment.findOne({ checkoutId: order.checkoutId });
  if (!payment?.capturedProviderPaymentId) throw conflict("This order has no captured payment");
  const left = refundableLeft(order);
  if (left <= 0) throw conflict("This order has nothing left to refund");
  const amount = input.amountPaise ?? left;
  if (amount > left) throw conflict("This is more than what is left to refund on this order");
  const providerPaymentId = payment.capturedProviderPaymentId;

  return runInTransaction(async (session) => {
    const now = new Date();
    await reserve(order._id, amount, session);
    const [refund] = await Refund.create(
      [
        {
          kind: "ORDER",
          paymentId: payment._id,
          checkoutId: order.checkoutId,
          customerId: order.customerId,
          orderId: order._id,
          sellerId: order.sellerId,
          storeId: order.storeId,
          provider: payment.provider,
          providerPaymentId,
          amountPaise: amount,
          currency: order.currency,
          reason: input.reason,
          note: input.note ?? null,
          status: approved ? "APPROVED" : "REQUESTED",
          requestedBy: by.id,
          ...(approved ? { decidedBy: by.id, decidedAt: now } : {}),
        },
      ],
      { session },
    );
    if (!refund) throw new Error("refund was not created");
    await outbox(approved ? "refund.approved" : "refund.requested", refund, {}, session);
    if (approved) {
      await recordAudit(
        {
          actorId: by.id,
          action: "refund.issued",
          targetType: "Refund",
          targetId: refund._id.toString(),
          metadata: { orderId: order._id.toString(), amountPaise: amount, reason: input.reason },
          ip: meta?.ip ?? null,
          requestId: meta?.requestId ?? null,
        },
        session,
      );
    }
    return refund;
  });
};

// the refund for a cancelled booking (booking.service). it is made inside the
// booking's own transaction, so the cancellation and the refund commit together;
// approved at once. the caller sends it to the provider after the commit
// (submitRefund), and the refund job sends it if that never happens.
export const createBookingRefund = async (
  order: OrderDocument,
  amountPaise: number,
  byUserId: string | null,
  note: string | null,
  session: ClientSession,
) => {
  const payment = await Payment.findOne({ checkoutId: order.checkoutId }, null, { session });
  if (!payment?.capturedProviderPaymentId) return null;
  const now = new Date();
  await reserve(order._id, amountPaise, session);
  const [refund] = await Refund.create(
    [
      {
        kind: "ORDER",
        paymentId: payment._id,
        checkoutId: order.checkoutId,
        customerId: order.customerId,
        orderId: order._id,
        sellerId: order.sellerId,
        storeId: order.storeId,
        provider: payment.provider,
        providerPaymentId: payment.capturedProviderPaymentId,
        amountPaise,
        currency: order.currency,
        reason: "BOOKING_CANCELLED",
        note,
        status: "APPROVED",
        requestedBy: byUserId,
        decidedBy: byUserId,
        decidedAt: now,
      },
    ],
    { session },
  );
  if (!refund) throw new Error("refund was not created");
  await outbox("refund.approved", refund, {}, session);
  return refund;
};

// POST /refunds: the customer asks; the seller or an admin decides
export const requestRefund = async (
  user: AuthUser,
  input: z.infer<typeof requestRefundSchema>,
  deps: PaymentDeps,
) => {
  const order = await Order.findOne({ _id: input.orderId, customerId: user.id });
  if (!order) throw notFound("Order not found");
  if (order.status !== "PAID" && order.status !== "PARTIALLY_REFUNDED") {
    throw conflict("Only paid orders can be refunded");
  }
  const windowMs = deps.config.refunds.windowDays * 24 * 60 * 60 * 1000;
  if (!order.paidAt || order.paidAt.getTime() + windowMs < Date.now()) {
    throw conflict(
      `Refunds can be asked for up to ${String(deps.config.refunds.windowDays)} days after paying`,
    );
  }
  return toRefundResponse(await createOrderRefund(order, input, user, false, null));
};

// POST /refunds/issue: an admin refunds directly (no window, approved at once)
export const issueRefund = async (
  admin: AuthUser,
  input: z.infer<typeof requestRefundSchema>,
  meta: RequestMeta,
  deps: PaymentDeps,
) => {
  const order = await Order.findById(input.orderId);
  if (!order) throw notFound("Order not found");
  if (order.status !== "PAID" && order.status !== "PARTIALLY_REFUNDED") {
    throw conflict("Only paid orders can be refunded");
  }
  const refund = await createOrderRefund(order, input, admin, true, meta);
  return toAdminRefund(await submitRefund(refund._id.toString(), deps));
};

// ---------- 2. deciding ----------

export const approveRefund = async (
  actor: AuthUser,
  refundId: string,
  input: z.infer<typeof approveRefundSchema>,
  meta: RequestMeta,
  deps: PaymentDeps,
) => {
  await loadForReview(actor, refundId);
  const approved = await runInTransaction(async (session) => {
    const refund = await Refund.findOneAndUpdate(
      { _id: refundId, status: "REQUESTED" },
      {
        $set: {
          status: "APPROVED",
          decidedBy: actor.id,
          decidedAt: new Date(),
          decisionNote: input.note ?? null,
        },
      },
      { session, returnDocument: "after" },
    );
    if (!refund) return null;
    await outbox("refund.approved", refund, {}, session);
    await recordAudit(
      {
        actorId: actor.id,
        action: "refund.approved",
        targetType: "Refund",
        targetId: refundId,
        metadata: { amountPaise: refund.amountPaise },
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return refund;
  });
  if (!approved) throw conflict("This refund has already been decided");
  const refund = await submitRefund(refundId, deps);
  return isAdmin(actor) ? toAdminRefund(refund) : toSellerRefund(refund);
};

const closeUnapproved = async (
  refundId: string,
  status: "REJECTED" | "CANCELLED",
  changes: Record<string, unknown>,
  audit: { actorId: string; action: string; meta: RequestMeta | null },
) => {
  const closed = await runInTransaction(async (session) => {
    const refund = await Refund.findOneAndUpdate(
      { _id: refundId, status: "REQUESTED" },
      { $set: { status, ...changes } },
      { session, returnDocument: "after" },
    );
    if (!refund) return null;
    await releaseReservation(refund, session);
    await outbox(`refund.${status.toLowerCase()}`, refund, {}, session);
    await recordAudit(
      {
        actorId: audit.actorId,
        action: audit.action,
        targetType: "Refund",
        targetId: refundId,
        ip: audit.meta?.ip ?? null,
        requestId: audit.meta?.requestId ?? null,
      },
      session,
    );
    return refund;
  });
  if (!closed) throw conflict("This refund has already been decided");
  return closed;
};

export const rejectRefund = async (
  actor: AuthUser,
  refundId: string,
  input: z.infer<typeof rejectRefundSchema>,
  meta: RequestMeta,
) => {
  await loadForReview(actor, refundId);
  const refund = await closeUnapproved(
    refundId,
    "REJECTED",
    { decidedBy: actor.id, decidedAt: new Date(), decisionNote: input.note },
    { actorId: actor.id, action: "refund.rejected", meta },
  );
  return isAdmin(actor) ? toAdminRefund(refund) : toSellerRefund(refund);
};

// the customer changed their mind before anyone decided
export const cancelMyRefund = async (user: AuthUser, refundId: string, meta: RequestMeta) => {
  const own = await Refund.findOne({ _id: refundId, customerId: user.id });
  if (!own) throw notFound("Refund not found");
  return toRefundResponse(
    await closeUnapproved(
      refundId,
      "CANCELLED",
      {},
      { actorId: user.id, action: "refund.cancelled", meta },
    ),
  );
};

// ---------- 3. talking to the provider ----------

// moves a PROCESSING refund on, given the provider's view of it
const applyProviderRefund = async (
  refund: RefundDocument,
  pr: ProviderRefund,
  deps: PaymentDeps,
): Promise<RefundDocument> => {
  if (pr.amountPaise !== refund.amountPaise) {
    deps.logger.error(
      { refundId: refund._id.toString(), providerRefundId: pr.id },
      "Provider refund amount differs from ours",
    );
  }
  const saved = await Refund.findOneAndUpdate(
    { _id: refund._id, status: "PROCESSING" },
    {
      $set: {
        providerRefundId: pr.id,
        providerStatus: pr.status,
        lastSyncedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  if (!saved) return (await Refund.findById(refund._id)) ?? refund;
  if (pr.status === "PROCESSED") return completeRefund(saved);
  if (pr.status === "FAILED") {
    return failRefund(saved, {
      code: "PROVIDER_REFUND_FAILED",
      description: "The provider could not refund this payment",
    });
  }
  return saved;
};

// the money is back with the customer: record it everywhere, once
const completeRefund = async (refund: RefundDocument) => {
  await runInTransaction(async (session) => {
    const now = new Date();
    const done = await Refund.findOneAndUpdate(
      { _id: refund._id, status: "PROCESSING" },
      { $set: { status: "SUCCEEDED", succeededAt: now, lastError: null } },
      { session, returnDocument: "after" },
    );
    if (!done) return;

    if (done.kind === "RECOVERY") {
      await PaymentAttempt.updateOne(
        { _id: done.attemptId },
        { $set: { refundId: done._id } },
        { session },
      );
      await outbox("refund.succeeded", done, {}, session);
      return;
    }

    const order = await Order.findById(done.orderId, null, { session });
    if (!order) throw new Error("refunded order is missing");
    const split = splitRefund(order.totals, order.refundedPaise, done.amountPaise);
    const full = order.refundedPaise + done.amountPaise >= order.totals.totalPaise;
    const moved = await Order.updateOne(
      { _id: order._id, refundPendingPaise: mongoose.trusted({ $gte: done.amountPaise }) },
      {
        $inc: { refundPendingPaise: -done.amountPaise, refundedPaise: done.amountPaise },
        $set: { status: full ? "REFUNDED" : "PARTIALLY_REFUNDED", refundedAt: now },
      },
      { session },
    );
    // the reservation was made when the refund was created; without it, roll back
    if (moved.modifiedCount !== 1) throw new Error("refund reservation is missing");
    await Refund.updateOne({ _id: done._id }, { $set: split }, { session });

    const payment = await Payment.findOneAndUpdate(
      { _id: done.paymentId },
      { $inc: { refundedPaise: done.amountPaise }, $set: { refundedAt: now } },
      { session, returnDocument: "after" },
    );
    if (payment) {
      const status =
        payment.refundedPaise >= payment.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";
      await Payment.updateOne(
        { _id: payment._id, status: mongoose.trusted({ $in: statusesThatCanBecome(status) }) },
        { $set: { status } },
        { session },
      );
    }

    if (full) {
      // nothing more to download, and the goods go back on the shelf
      await DownloadGrant.updateMany(
        { orderId: order._id, revokedAt: null },
        { $set: { revokedAt: now } },
        { session },
      );
      for (const item of order.items) {
        if (item.type !== "PHYSICAL" || !item.sku) continue;
        await Product.updateOne(
          { _id: item.productId, "physical.variants.sku": item.sku },
          {
            $inc: {
              "physical.variants.$.onHand": item.quantity,
              "physical.variants.$.available": item.quantity,
            },
          },
          { session },
        );
      }
    }
    await outbox("refund.succeeded", done, { ...split, fullyRefunded: full }, session);
  });
  return (await Refund.findById(refund._id)) ?? refund;
};

// the provider said no: free the amount so it can be asked for again
const failRefund = async (
  refund: RefundDocument,
  error: { code: string | null; description: string },
) => {
  await runInTransaction(async (session) => {
    const failed = await Refund.findOneAndUpdate(
      { _id: refund._id, status: "PROCESSING" },
      { $set: { status: "FAILED", failedAt: new Date(), lastError: error } },
      { session, returnDocument: "after" },
    );
    if (!failed) return;
    await releaseReservation(failed, session);
    await outbox("refund.failed", failed, { error }, session);
  });
  return (await Refund.findById(refund._id)) ?? refund;
};

// sends the refund to the provider. "no answer" leaves it PROCESSING for syncRefund
const sendToProvider = async (refund: RefundDocument, deps: PaymentDeps) => {
  const provider = deps.providers.get(refund.provider);
  const id = refund._id.toString();
  if (!provider) {
    deps.logger.warn({ refundId: id }, "Refund provider is not configured, will retry");
    return refund;
  }
  try {
    const pr = await provider.createRefund({
      paymentId: refund.providerPaymentId,
      amountPaise: refund.amountPaise,
      receipt: id,
      notes: { refundId: id, paymentId: refund.paymentId.toString() },
      // a new key per send: a send is only repeated after the provider showed
      // it has no refund with our receipt
      idempotencyKey: `refund-${id}-${String(refund.submitAttempts)}`,
    });
    return await applyProviderRefund(refund, pr, deps);
  } catch (error) {
    if (!isProviderError(error)) throw error;
    const lastError = { code: error.providerCode, description: error.message };
    if (error.kind === "UNCERTAIN") {
      deps.logger.warn({ err: error, refundId: id }, "Refund outcome unknown, will check again");
      await Refund.updateOne({ _id: refund._id, status: "PROCESSING" }, { $set: { lastError } });
      return (await Refund.findById(refund._id)) ?? refund;
    }
    deps.logger.warn({ err: error, refundId: id }, "Provider refused the refund");
    return failRefund(refund, lastError);
  }
};

// APPROVED -> PROCESSING (claimed, so it is only sent once) -> provider
export const submitRefund = async (refundId: string, deps: PaymentDeps) => {
  const now = new Date();
  const claimed = await Refund.findOneAndUpdate(
    { _id: refundId, status: "APPROVED" },
    {
      // lastSyncedAt too: the refund job checks it again once this is old
      $set: { status: "PROCESSING", lastSubmittedAt: now, lastSyncedAt: now, lastError: null },
      $inc: { submitAttempts: 1 },
    },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const current = await Refund.findById(refundId);
    if (!current) throw notFound("Refund not found");
    return current;
  }
  return sendToProvider(claimed, deps);
};

// asks the provider where a PROCESSING refund stands. throws if it does not answer.
export const syncRefund = async (refund: RefundDocument, deps: PaymentDeps, now = new Date()) => {
  if (refund.status !== "PROCESSING") return refund;
  const provider = deps.providers.get(refund.provider);
  if (!provider) return refund;

  if (refund.providerRefundId) {
    return applyProviderRefund(refund, await provider.fetchRefund(refund.providerRefundId), deps);
  }
  // the send got no answer: did the provider make it anyway?
  const id = refund._id.toString();
  const found = (await provider.fetchPaymentRefunds(refund.providerPaymentId)).find(
    (r) => r.receipt === id,
  );
  if (found) return applyProviderRefund(refund, found, deps);

  // not there. a send still in flight could appear any moment, so only send
  // again once the last one is long finished
  const sentAt = refund.lastSubmittedAt?.getTime() ?? 0;
  if (now.getTime() - sentAt < REFUND_LIMITS.RECHECK_AFTER_MS) return refund;
  if (refund.submitAttempts >= REFUND_LIMITS.MAX_AUTO_SUBMITS) {
    return failRefund(refund, {
      code: "NOT_SUBMITTED",
      description: "The provider never confirmed this refund; retry it from the admin panel",
    });
  }
  const again = await Refund.findOneAndUpdate(
    {
      _id: refund._id,
      status: "PROCESSING",
      providerRefundId: null,
      submitAttempts: refund.submitAttempts,
    },
    { $set: { lastSubmittedAt: now, lastSyncedAt: now }, $inc: { submitAttempts: 1 } },
    { returnDocument: "after" },
  );
  return again ? sendToProvider(again, deps) : refund;
};

// ---------- 4. admin recovery ----------

// a FAILED refund is approved again (the amount is reserved again first)
export const retryRefund = async (
  admin: AuthUser,
  refundId: string,
  meta: RequestMeta,
  deps: PaymentDeps,
) => {
  const retried = await runInTransaction(async (session) => {
    const refund = await Refund.findOneAndUpdate(
      { _id: refundId, status: "FAILED" },
      { $set: { status: "APPROVED", failedAt: null, decidedBy: admin.id, decidedAt: new Date() } },
      { session, returnDocument: "after" },
    );
    if (!refund) return null;
    if (refund.kind === "ORDER") await reserve(refund.orderId, refund.amountPaise, session);
    await recordAudit(
      {
        actorId: admin.id,
        action: "refund.retried",
        targetType: "Refund",
        targetId: refundId,
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return refund;
  });
  if (!retried) {
    if (!(await Refund.exists({ _id: refundId }))) throw notFound("Refund not found");
    throw conflict("Only failed refunds can be retried");
  }
  return toAdminRefund(await submitRefund(refundId, deps));
};

// POST /refunds/:id/sync: ask the provider now instead of waiting for the job
export const syncRefundNow = async (refundId: string, deps: PaymentDeps) => {
  const refund = await Refund.findById(refundId);
  if (!refund) throw notFound("Refund not found");
  if (refund.status === "APPROVED") return toAdminRefund(await submitRefund(refundId, deps));
  return toAdminRefund(await askProvider(() => syncRefund(refund, deps), deps));
};

// money captured that we could not honour (payment-attempts flagged
// refundRequired) goes back on its own, one refund per attempt
export const createRecoveryRefunds = async (deps: PaymentDeps, batchSize = 20) => {
  const attempts = await PaymentAttempt.find({
    refundRequired: true,
    refundId: null,
    status: "CAPTURED",
  }).limit(batchSize);
  let created = 0;
  for (const attempt of attempts) {
    const payment = await Payment.findById(attempt.paymentId);
    if (!payment) continue;
    let refund: RefundDocument | null = null;
    try {
      refund = await runInTransaction(async (session) => {
        const [made] = await Refund.create(
          [
            {
              kind: "RECOVERY",
              paymentId: payment._id,
              checkoutId: payment.checkoutId,
              customerId: payment.userId,
              attemptId: attempt._id,
              provider: attempt.provider,
              providerPaymentId: attempt.providerPaymentId,
              amountPaise: attempt.amountPaise,
              currency: attempt.currency,
              reason: "PAYMENT_RECOVERY",
              note: attempt.notCapturedReason ?? null,
              status: "APPROVED",
            },
          ],
          { session },
        );
        if (!made) throw new Error("refund was not created");
        await PaymentAttempt.updateOne(
          { _id: attempt._id },
          { $set: { refundId: made._id } },
          { session },
        );
        await outbox("refund.approved", made, {}, session);
        return made;
      });
      created += 1;
    } catch (error) {
      // another worker made it first
      if (!isDuplicateKeyError(error)) throw error;
    }
    if (refund) await submitRefund(refund._id.toString(), deps);
  }
  return created;
};

// the refund job: sends approved refunds that were never sent (crash after
// approval), re-checks refunds waiting on the provider, and starts recovery refunds
export const syncRefunds = async (deps: PaymentDeps, now = new Date(), batchSize = 50) => {
  const staleBefore = new Date(now.getTime() - REFUND_LIMITS.RECHECK_AFTER_MS);
  let checked = 0;

  const unsent = await Refund.find({
    status: "APPROVED",
    updatedAt: mongoose.trusted({ $lte: new Date(now.getTime() - 30_000) }),
  }).limit(batchSize);
  for (const refund of unsent) {
    await submitRefund(refund._id.toString(), deps);
    checked += 1;
  }

  // lastSyncedAt is set on every send and every check
  const waiting = await Refund.find({
    status: "PROCESSING",
    lastSyncedAt: mongoose.trusted({ $lte: staleBefore }),
  })
    .sort({ updatedAt: 1 })
    .limit(batchSize);
  for (const refund of waiting) {
    try {
      await syncRefund(refund, deps, now);
      // checked: come back later, not on every run
      await Refund.updateOne(
        { _id: refund._id, status: "PROCESSING" },
        { $set: { lastSyncedAt: now } },
      );
      checked += 1;
    } catch (error) {
      deps.logger.warn({ err: error, refundId: refund._id.toString() }, "Refund check failed");
    }
  }

  const recovered = await createRecoveryRefunds(deps);
  return { checked, recovered };
};

// webhooks: the provider says something happened to a refund. we never trust
// the payload, we look it up (so late or repeated events change nothing)
export const syncRefundsForEvent = async (
  event: {
    providerRefundId: string | null;
    refundReceipt: string | null;
    providerPaymentId: string | null;
  },
  deps: PaymentDeps,
) => {
  const ids: Record<string, unknown>[] = [];
  if (event.providerRefundId) ids.push({ providerRefundId: event.providerRefundId });
  if (event.refundReceipt && objectIdSchema.safeParse(event.refundReceipt).success) {
    ids.push({ _id: event.refundReceipt });
  }
  let refunds = ids.length > 0 ? await Refund.find({ $or: mongoose.trusted(ids) }) : [];
  if (refunds.length === 0 && event.providerPaymentId) {
    refunds = await Refund.find({
      providerPaymentId: event.providerPaymentId,
      status: "PROCESSING",
    });
  }
  const results: string[] = [];
  for (const refund of refunds) {
    const synced = await syncRefund(refund, deps);
    results.push(`${synced._id.toString()}: ${synced.status}`);
  }
  return results;
};

// ---------- reading ----------

const page = async (
  filter: Record<string, unknown>,
  query: z.infer<typeof refundListQuerySchema>,
) => {
  // the caller's fixed filter goes last, so a query value can never widen it
  const where = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.orderId ? { orderId: query.orderId } : {}),
    ...(query.paymentId ? { paymentId: query.paymentId } : {}),
    ...filter,
  };
  const [refunds, total] = await Promise.all([
    Refund.find(where)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Refund.countDocuments(where),
  ]);
  return { refunds, total };
};

export const listMyRefunds = async (
  user: AuthUser,
  query: z.infer<typeof refundListQuerySchema>,
) => {
  const { refunds, total } = await page({ customerId: user.id, kind: "ORDER" }, query);
  return { refunds: refunds.map(toRefundResponse), total };
};

export const getMyRefund = async (user: AuthUser, refundId: string) => {
  const refund = await Refund.findOne({ _id: refundId, customerId: user.id });
  if (!refund) throw notFound("Refund not found");
  return toRefundResponse(refund);
};

export const listSellingRefunds = async (
  user: AuthUser,
  query: z.infer<typeof refundListQuerySchema>,
) => {
  const sellerId = await sellerIdOf(user.id);
  if (!sellerId) throw forbidden("You do not have a seller profile");
  const { refunds, total } = await page({ sellerId }, query);
  return { refunds: refunds.map(toSellerRefund), total };
};

export const listAllRefunds = async (query: z.infer<typeof refundListQuerySchema>) => {
  const { refunds, total } = await page({}, query);
  return { refunds: refunds.map(toAdminRefund), total };
};

export const getRefundForAdmin = async (refundId: string) => {
  const refund = await Refund.findById(refundId);
  if (!refund) throw notFound("Refund not found");
  return toAdminRefund(refund);
};
