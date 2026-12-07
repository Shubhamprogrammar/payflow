import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import { PAYMENT_LIMITS, PAYMENT_STATUSES } from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import { Booking } from "../models/booking.model.js";
import { Cart } from "../models/cart.model.js";
import { Checkout, type CheckoutDocument } from "../models/checkout.model.js";
import { DownloadGrant } from "../models/download-grant.model.js";
import { InventoryReservation } from "../models/inventory-reservation.model.js";
import { Order } from "../models/order.model.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { PaymentAttempt, type PaymentAttemptDocument } from "../models/payment-attempt.model.js";
import { Payment, type PaymentDocument } from "../models/payment.model.js";
import { Product } from "../models/product.model.js";
import {
  badRequest,
  conflict,
  createAppError,
  isDuplicateKeyError,
  notFound,
} from "../utils/errors.js";
import { statusesThatCanBecome } from "../utils/payment-state.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import type { AuthUser } from "./auth.service.js";
import { expireCheckout, sweepExpiredCheckouts } from "./checkout.service.js";
import {
  isProviderError,
  type PaymentProvider,
  type ProviderPayment,
} from "./providers/payment-provider.js";

// how a customer pays for a checkout:
//
// 1. POST /payments            -> one Payment per checkout + a provider order
// 2. the browser opens the provider's checkout and the customer pays
// 3. POST /payments/mine/:id/verify with what the provider handed the browser:
//    we check the signature, ask the provider what really happened, and only
//    then capture the money and fulfil the orders.
//
// the money is only captured while the checkout still holds the stock (the
// checkout is locked first, see captureAndFulfil). a payment that arrives after
// the checkout closed is never captured, and the bank releases the hold.
// if our server dies half way, reconcile (customer, admin or the expiry sweep)
// asks the provider again and finishes the job. a provider timeout is never
// read as a failure.

export interface PaymentDeps {
  config: AppConfig;
  logger: Logger;
  // null when the keys are not set (dev/test): payment endpoints answer 503
  provider: PaymentProvider | null;
}

// ---------- input schemas ----------

export const startPaymentSchema = z.object({ checkoutId: objectIdSchema });

const providerIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_]+$/, "Invalid provider id");

// what the provider's checkout gives the browser on success
// (razorpay: razorpay_order_id, razorpay_payment_id, razorpay_signature)
export const verifyPaymentSchema = z.object({
  providerOrderId: providerIdSchema,
  providerPaymentId: providerIdSchema,
  signature: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/i, "Invalid signature"),
});

export const paymentParamsSchema = z.object({ id: objectIdSchema });

export const adminPaymentsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PAYMENT_STATUSES).optional(),
  userId: objectIdSchema.optional(),
  checkoutId: objectIdSchema.optional(),
});

// ---------- what we send back ----------

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

export const toPaymentResponse = (payment: PaymentDocument) => ({
  id: payment._id.toString(),
  checkoutId: payment.checkoutId.toString(),
  provider: payment.provider,
  status: payment.status,
  amountPaise: payment.amountPaise,
  currency: payment.currency,
  providerOrderId: payment.providerOrderId ?? null,
  method: payment.method ?? null,
  lastError: payment.lastError
    ? { code: payment.lastError.code ?? null, description: payment.lastError.description ?? null }
    : null,
  authorizedAt: iso(payment.authorizedAt),
  capturedAt: iso(payment.capturedAt),
  failedAt: iso(payment.failedAt),
  cancelledAt: iso(payment.cancelledAt),
  createdAt: payment.createdAt.toISOString(),
});

const toAttemptResponse = (attempt: PaymentAttemptDocument) => ({
  id: attempt._id.toString(),
  providerPaymentId: attempt.providerPaymentId,
  status: attempt.status,
  amountPaise: attempt.amountPaise,
  currency: attempt.currency,
  method: attempt.method ?? null,
  errorCode: attempt.errorCode ?? null,
  errorDescription: attempt.errorDescription ?? null,
  notCapturedReason: attempt.notCapturedReason ?? null,
  refundRequired: attempt.refundRequired,
  lastSyncedAt: attempt.lastSyncedAt.toISOString(),
  createdAt: attempt.createdAt.toISOString(),
});

// admins also see every try and who paid
const toAdminPayment = async (payment: PaymentDocument) => ({
  ...toPaymentResponse(payment),
  userId: payment.userId.toString(),
  capturedProviderPaymentId: payment.capturedProviderPaymentId ?? null,
  lastReconciledAt: iso(payment.lastReconciledAt),
  attempts: (await PaymentAttempt.find({ paymentId: payment._id }).sort({ createdAt: 1 })).map(
    toAttemptResponse,
  ),
});

// ---------- small helpers ----------

const requireProvider = (deps: PaymentDeps) => {
  if (!deps.provider) {
    throw createAppError("SERVICE_UNAVAILABLE", "Online payments are not configured");
  }
  return deps.provider;
};

// a provider error seen by a request: "not sure" becomes a 503 the client can retry
const providerFailure = (error: unknown, deps: PaymentDeps) => {
  if (!isProviderError(error)) return error;
  deps.logger.warn({ err: error, kind: error.kind }, "Payment provider call failed");
  return createAppError(
    "SERVICE_UNAVAILABLE",
    error.kind === "UNCERTAIN"
      ? "The payment provider is not answering. If you paid, we will confirm it shortly."
      : "The payment provider refused the request, please try again later",
    undefined,
    error,
  );
};

const askProvider = async <T>(work: () => Promise<T>, deps: PaymentDeps): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw providerFailure(error, deps);
  }
};

const loadOwnPayment = async (user: AuthUser, paymentId: string) => {
  const payment = await Payment.findOne({ _id: paymentId, userId: user.id });
  if (!payment) throw notFound("Payment not found");
  return payment;
};

const outbox = (
  type: string,
  aggregateId: string,
  payload: Record<string, unknown>,
  session: ClientSession,
) => OutboxEvent.create([{ type, aggregateType: "Payment", aggregateId, payload }], { session });

// ---------- 1. start ----------

const providerCheckout = (
  payment: PaymentDocument,
  checkout: CheckoutDocument,
  provider: PaymentProvider,
) => ({
  payment: toPaymentResponse(payment),
  // everything the browser needs to open the provider's checkout
  providerCheckout: {
    provider: provider.name,
    key: provider.publicKey,
    orderId: payment.providerOrderId,
    amountPaise: payment.amountPaise,
    currency: payment.currency,
    // close the payment window when our hold ends (razorpay checkout: `timeout`)
    timeoutSeconds: Math.max(0, Math.floor((checkout.expiresAt.getTime() - Date.now()) / 1000)),
  },
});

// creates the provider order once. a claim on the payment stops two requests
// from creating two orders; an order the customer never sees can never be paid.
const createProviderOrder = async (
  payment: PaymentDocument,
  provider: PaymentProvider,
  deps: PaymentDeps,
) => {
  const now = new Date();
  const claimed = await Payment.findOneAndUpdate(
    {
      _id: payment._id,
      providerOrderId: null,
      status: mongoose.trusted({ $in: statusesThatCanBecome("PENDING") }),
      // free, or claimed so long ago that request must have died
      orderClaimedAt: mongoose.trusted({
        $not: { $gt: new Date(now.getTime() - PAYMENT_LIMITS.ORDER_CLAIM_MS) },
      }),
    },
    { $set: { orderClaimedAt: now } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const fresh = await Payment.findById(payment._id);
    if (fresh?.providerOrderId) return fresh;
    throw conflict("Your payment is being prepared, please try again in a moment");
  }

  const ids = { checkoutId: payment.checkoutId.toString(), paymentId: payment._id.toString() };
  let order;
  try {
    order = await provider.createOrder({
      amountPaise: payment.amountPaise,
      currency: payment.currency,
      receipt: ids.paymentId,
      notes: ids,
      // a bit longer than our hold, so a payment made in time can still be captured
      captureWithinMinutes: deps.config.checkout.ttlMinutes + 15,
    });
  } catch (error) {
    const rejected = isProviderError(error) && error.kind === "REJECTED";
    await Payment.updateOne(
      { _id: payment._id, providerOrderId: null },
      rejected
        ? {
            $set: {
              status: "FAILED",
              failedAt: now,
              orderClaimedAt: null,
              lastError: { code: error.providerCode, description: error.message },
            },
          }
        : // unknown outcome: an order may exist, but nobody can pay an order they never saw
          { $set: { orderClaimedAt: null } },
    );
    throw providerFailure(error, deps);
  }

  if (order.amountPaise !== payment.amountPaise || order.currency !== payment.currency) {
    deps.logger.error({ ...ids, providerOrderId: order.id }, "Provider order amount mismatch");
    throw createAppError("INTERNAL_ERROR", "Could not prepare the payment");
  }

  const updated = await runInTransaction(async (session) => {
    const saved = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        providerOrderId: null,
        status: mongoose.trusted({ $in: statusesThatCanBecome("PENDING") }),
      },
      { $set: { providerOrderId: order.id, status: "PENDING", orderClaimedAt: null } },
      { session, returnDocument: "after" },
    );
    if (!saved) return null;
    await Checkout.updateOne(
      { _id: payment.checkoutId, status: "PENDING_PAYMENT" },
      { $set: { paymentStartedAt: now } },
      { session },
    );
    return saved;
  });
  // the checkout closed while we were talking to the provider
  if (!updated) throw conflict("This checkout has closed, please start again");
  return updated;
};

export const startPayment = async (user: AuthUser, checkoutId: string, deps: PaymentDeps) => {
  const provider = requireProvider(deps);
  const checkout = await Checkout.findOne({ _id: checkoutId, userId: user.id });
  if (!checkout) throw notFound("Checkout not found");
  if (checkout.status === "PAID") throw conflict("This checkout is already paid");
  if (checkout.status !== "PENDING_PAYMENT") {
    throw conflict(`This checkout has ${checkout.status.toLowerCase()}, please start again`);
  }
  if (checkout.expiresAt.getTime() - Date.now() < PAYMENT_LIMITS.MIN_SECONDS_LEFT * 1000) {
    throw conflict("This checkout is about to expire, please start again");
  }
  // razorpay is set up for rupees here; other currencies come with stripe (phase 6)
  if (checkout.currency !== "INR") {
    throw badRequest(`Payments in ${checkout.currency} are not supported yet`);
  }
  if (checkout.totals.totalPaise < PAYMENT_LIMITS.MIN_AMOUNT_PAISE) {
    throw badRequest("Orders under 1.00 cannot be paid online");
  }

  // one payment per checkout (unique index): a second call gets the same one
  let payment = await Payment.findOne({ checkoutId });
  if (!payment) {
    try {
      payment = await Payment.create({
        checkoutId,
        userId: user.id,
        provider: provider.name,
        amountPaise: checkout.totals.totalPaise,
        currency: checkout.currency,
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      payment = await Payment.findOne({ checkoutId });
    }
    if (!payment) throw new Error("payment was not created");
  }
  if (!checkout.paymentId) {
    await Checkout.updateOne({ _id: checkoutId }, { $set: { paymentId: payment._id } });
  }

  if (payment.status === "CAPTURED") throw conflict("This checkout is already paid");
  if (payment.status === "AUTHORIZED") throw conflict("Your payment is being confirmed");
  if (payment.status === "CANCELLED")
    throw conflict("This checkout has closed, please start again");

  if (!payment.providerOrderId) payment = await createProviderOrder(payment, provider, deps);
  return providerCheckout(payment, checkout, provider);
};

// ---------- 2. settling what the provider tells us ----------

type Outcome =
  // money captured and orders paid, now or by an earlier call
  | "CAPTURED"
  // capture sent but the answer was lost: reconcile will finish it
  | "CAPTURE_PENDING"
  // the customer has not finished paying
  | "WAITING"
  | "FAILED"
  // authorised but not captured (checkout closed, another try in progress, wrong amount)
  | "NOT_CAPTURED"
  // captured by the provider for a checkout that had already closed
  | "REFUND_REQUIRED"
  | "IGNORED";

const saveAttempt = (payment: PaymentDocument, pp: ProviderPayment, now: Date) =>
  PaymentAttempt.findOneAndUpdate(
    { providerPaymentId: pp.id },
    {
      $setOnInsert: {
        paymentId: payment._id,
        checkoutId: payment.checkoutId,
        provider: payment.provider,
        providerPaymentId: pp.id,
        providerOrderId: pp.orderId,
      },
      $set: {
        status: pp.status,
        amountPaise: pp.amountPaise,
        currency: pp.currency,
        method: pp.method,
        errorCode: pp.errorCode,
        errorDescription: pp.errorDescription,
        lastSyncedAt: now,
      },
    },
    { upsert: true, returnDocument: "after" },
  );

const noteNotCaptured = (providerPaymentId: string, reason: string) =>
  PaymentAttempt.updateOne({ providerPaymentId }, { $set: { notCapturedReason: reason } });

// the paid checkout keeps what it held: stock leaves the shelf, slots and
// downloads become the customer's, and the bought lines leave the cart
const confirmCheckout = async (checkout: CheckoutDocument, now: Date, session: ClientSession) => {
  const checkoutId = checkout._id;
  await Order.updateMany(
    { checkoutId, status: "PENDING_PAYMENT" },
    { $set: { status: "PAID", paidAt: now } },
    { session },
  );
  const orders = await Order.find({ checkoutId }, null, { session });

  // held units were already taken out of `available`; now they leave `onHand` too
  for (const hold of await InventoryReservation.find({ checkoutId, status: "HELD" }, null, {
    session,
  })) {
    const flipped = await InventoryReservation.updateOne(
      { _id: hold._id, status: "HELD" },
      { $set: { status: "CONFIRMED", confirmedAt: now } },
      { session },
    );
    if (flipped.modifiedCount !== 1) continue;
    await Product.updateOne(
      {
        _id: hold.productId,
        "physical.variants": mongoose.trusted({
          $elemMatch: { sku: hold.sku, reserved: { $gte: hold.quantity } },
        }),
      },
      {
        $inc: {
          "physical.variants.$.reserved": -hold.quantity,
          "physical.variants.$.onHand": -hold.quantity,
        },
      },
      { session },
    );
  }

  // the slot counter already counts these places
  await Booking.updateMany(
    { checkoutId, status: "HELD" },
    { $set: { status: "CONFIRMED", confirmedAt: now } },
    { session },
  );

  const digital = orders.flatMap((order) =>
    order.items.filter((item) => item.type === "DIGITAL").map((item) => ({ order, item })),
  );
  if (digital.length > 0) {
    const products = await Product.find(
      { _id: mongoose.trusted({ $in: digital.map((d) => d.item.productId) }) },
      null,
      { session },
    );
    const limits = new Map(
      products.map((p) => [p._id.toString(), p.digital?.downloadLimit ?? null]),
    );
    await DownloadGrant.create(
      digital.map(({ order, item }) => ({
        orderId: order._id,
        orderItemId: item._id,
        customerId: order.customerId,
        productId: item.productId,
        downloadLimit: limits.get(item.productId.toString()) ?? null,
      })),
      { session, ordered: true },
    );
  }

  // only the lines that were bought; anything added since stays in the cart
  const bought = orders.flatMap((order) =>
    order.items.map((item) => {
      if (item.type === "PHYSICAL") return { productId: item.productId, sku: item.sku };
      if (item.type === "SERVICE") return { productId: item.productId, slotStart: item.slotStart };
      return { productId: item.productId };
    }),
  );
  // bumping the version makes a cart edit racing with this one fail instead of
  // writing the old lines back
  await Cart.updateOne(
    { userId: checkout.userId },
    { $pull: { items: mongoose.trusted({ $or: bought }) }, $inc: { __v: 1 } },
    { session },
  );
  await Cart.updateOne(
    { userId: checkout.userId, items: mongoose.trusted({ $size: 0 }) },
    { $set: { currency: null } },
    { session },
  );
};

// marks the money as ours and the orders as paid, all in one transaction.
// running it twice for the same provider payment changes nothing.
const fulfil = async (payment: PaymentDocument, pp: ProviderPayment): Promise<Outcome> =>
  runInTransaction(async (session) => {
    const now = new Date();
    const fresh = await Payment.findById(payment._id, null, { session });
    if (fresh?.status === "CAPTURED" && fresh.capturedProviderPaymentId === pp.id)
      return "CAPTURED";

    const rightAmount = pp.amountPaise === payment.amountPaise && pp.currency === payment.currency;
    const checkout = rightAmount
      ? await Checkout.findOneAndUpdate(
          {
            _id: payment.checkoutId,
            status: "PENDING_PAYMENT",
            capturingProviderPaymentId: mongoose.trusted({ $in: [null, pp.id] }),
          },
          { $set: { status: "PAID", paidAt: now, capturingProviderPaymentId: null } },
          { session, returnDocument: "after" },
        )
      : null;

    if (!checkout) {
      // money was taken that we cannot honour: it must go back (refunds: phase 7)
      await PaymentAttempt.updateOne(
        { providerPaymentId: pp.id },
        {
          $set: {
            refundRequired: true,
            notCapturedReason: rightAmount ? "CHECKOUT_CLOSED" : "AMOUNT_MISMATCH",
          },
        },
        { session },
      );
      await outbox(
        "payment.refund_required",
        payment._id.toString(),
        { providerPaymentId: pp.id, amountPaise: pp.amountPaise, currency: pp.currency },
        session,
      );
      return "REFUND_REQUIRED";
    }

    const moved = await Payment.updateOne(
      { _id: payment._id, status: mongoose.trusted({ $in: statusesThatCanBecome("CAPTURED") }) },
      {
        $set: {
          status: "CAPTURED",
          capturedAt: now,
          capturedProviderPaymentId: pp.id,
          method: pp.method,
          lastError: null,
        },
      },
      { session },
    );
    // an open checkout always has an open payment; if not, roll everything back
    if (moved.modifiedCount !== 1) throw new Error("payment could not move to CAPTURED");

    await confirmCheckout(checkout, now, session);
    await outbox(
      "payment.captured",
      payment._id.toString(),
      {
        checkoutId: checkout._id.toString(),
        orderIds: checkout.orderIds.map((id) => id.toString()),
        providerPaymentId: pp.id,
        amountPaise: pp.amountPaise,
        currency: pp.currency,
      },
      session,
    );
    return "CAPTURED";
  });

// a failed capture gives up the lock so the checkout can expire (or another try win)
const unlockAfterFailedCapture = (
  payment: PaymentDocument,
  pp: ProviderPayment,
  error: { code: string | null; description: string },
) =>
  runInTransaction(async (session) => {
    const now = new Date();
    await Payment.updateOne(
      { _id: payment._id, status: "AUTHORIZED" },
      { $set: { status: "FAILED", failedAt: now, lastError: error } },
      { session },
    );
    await Checkout.updateOne(
      { _id: payment.checkoutId, capturingProviderPaymentId: pp.id },
      { $set: { capturingProviderPaymentId: null } },
      { session },
    );
    await PaymentAttempt.updateOne(
      { providerPaymentId: pp.id },
      { $set: { notCapturedReason: "CAPTURE_REFUSED" } },
      { session },
    );
  });

const captureAndFulfil = async (
  payment: PaymentDocument,
  pp: ProviderPayment,
  deps: PaymentDeps,
): Promise<Outcome> => {
  const provider = requireProvider(deps);

  // 1. lock the checkout to this try. while locked it cannot expire, be
  //    cancelled or be replaced, so the stock we charge for stays ours.
  const locked = await runInTransaction(async (session) => {
    const now = new Date();
    const checkout = await Checkout.findOneAndUpdate(
      {
        _id: payment.checkoutId,
        status: "PENDING_PAYMENT",
        capturingProviderPaymentId: mongoose.trusted({ $in: [null, pp.id] }),
      },
      { $set: { capturingProviderPaymentId: pp.id } },
      { session, returnDocument: "after" },
    );
    if (!checkout) return false;
    await Payment.updateOne(
      { _id: payment._id, status: mongoose.trusted({ $in: statusesThatCanBecome("AUTHORIZED") }) },
      { $set: { status: "AUTHORIZED", authorizedAt: now, method: pp.method } },
      { session },
    );
    return true;
  });
  if (!locked) {
    const fresh = await Payment.findById(payment._id);
    if (fresh?.status === "CAPTURED" && fresh.capturedProviderPaymentId === pp.id)
      return "CAPTURED";
    const checkout = await Checkout.findById(payment.checkoutId);
    await noteNotCaptured(
      pp.id,
      checkout?.status === "PENDING_PAYMENT" ? "ANOTHER_PAYMENT_IN_PROGRESS" : "CHECKOUT_CLOSED",
    );
    return "NOT_CAPTURED";
  }

  // 2. capture at the provider (never inside a transaction: it cannot be rolled back)
  let captured: ProviderPayment;
  try {
    captured = await provider.capturePayment(pp.id, payment.amountPaise, payment.currency);
  } catch (error) {
    if (!isProviderError(error)) throw error;
    if (error.kind === "UNCERTAIN") {
      // it may have worked: keep the lock, reconcile will find out
      deps.logger.warn({ err: error, providerPaymentId: pp.id }, "Capture outcome unknown");
      return "CAPTURE_PENDING";
    }
    // refused: maybe because it is already captured, so ask what is true now
    let latest: ProviderPayment;
    try {
      latest = await provider.fetchPayment(pp.id);
    } catch {
      return "CAPTURE_PENDING";
    }
    if (latest.status !== "CAPTURED") {
      deps.logger.warn({ err: error, providerPaymentId: pp.id }, "Capture refused");
      await unlockAfterFailedCapture(payment, pp, {
        code: error.providerCode,
        description: error.message,
      });
      return "FAILED";
    }
    captured = latest;
  }
  if (captured.status !== "CAPTURED") return "CAPTURE_PENDING";

  // 3. record it and fulfil the orders
  await saveAttempt(payment, captured, new Date());
  return fulfil(payment, captured);
};

// brings our records in line with one provider payment and acts on it
const settle = async (
  payment: PaymentDocument,
  pp: ProviderPayment,
  deps: PaymentDeps,
): Promise<Outcome> => {
  if (pp.orderId !== payment.providerOrderId) {
    deps.logger.warn(
      { paymentId: payment._id.toString(), providerPaymentId: pp.id },
      "Provider payment belongs to another order, ignored",
    );
    return "IGNORED";
  }
  const now = new Date();
  await saveAttempt(payment, pp, now);

  switch (pp.status) {
    case "CREATED":
      return "WAITING";
    case "FAILED":
      // only a waiting payment becomes FAILED, never one that is being captured
      await Payment.updateOne(
        { _id: payment._id, status: "PENDING" },
        {
          $set: {
            status: "FAILED",
            failedAt: now,
            lastError: { code: pp.errorCode, description: pp.errorDescription },
          },
        },
      );
      return "FAILED";
    case "AUTHORIZED":
      if (pp.amountPaise !== payment.amountPaise || pp.currency !== payment.currency) {
        deps.logger.error(
          { paymentId: payment._id.toString(), providerPaymentId: pp.id },
          "Authorised amount does not match, not capturing",
        );
        await noteNotCaptured(pp.id, "AMOUNT_MISMATCH");
        return "NOT_CAPTURED";
      }
      return captureAndFulfil(payment, pp, deps);
    case "CAPTURED":
      // captured without us (e.g. auto-capture on the account): honour it if we can
      return fulfil(payment, pp);
    case "REFUNDED":
      // refunds are tracked in phase 7
      return "IGNORED";
  }
};

// ---------- 3. verify (browser came back) ----------

export const verifyPayment = async (
  user: AuthUser,
  paymentId: string,
  input: z.infer<typeof verifyPaymentSchema>,
  deps: PaymentDeps,
) => {
  const provider = requireProvider(deps);
  const payment = await loadOwnPayment(user, paymentId);
  if (!payment.providerOrderId || input.providerOrderId !== payment.providerOrderId) {
    throw badRequest("This payment does not belong to this checkout");
  }

  // the signature proves the provider made this reply; it does not prove the
  // money is ours, so we still ask the provider for the payment itself
  const valid = await provider.verifyPayment({
    orderId: payment.providerOrderId,
    paymentId: input.providerPaymentId,
    signature: input.signature,
  });
  if (!valid) {
    deps.logger.warn({ paymentId }, "Payment signature check failed");
    throw badRequest("Payment signature is invalid");
  }

  const pp = await askProvider(() => provider.fetchPayment(input.providerPaymentId), deps);
  const outcome = await settle(payment, pp, deps);
  if (outcome === "NOT_CAPTURED") {
    throw conflict(
      "We could not confirm this payment (the checkout may have closed). You were not charged; your bank will release the amount.",
    );
  }
  if (outcome === "REFUND_REQUIRED") {
    throw conflict(
      "This checkout closed before your payment arrived. The amount will be refunded.",
    );
  }
  const fresh = await Payment.findById(payment._id);
  if (!fresh) throw notFound("Payment not found");
  return toPaymentResponse(fresh);
};

// ---------- 4. reconcile (ask the provider for every try) ----------

// successes first, so a failed try never hides a good one
const SETTLE_ORDER: Record<ProviderPayment["status"], number> = {
  CAPTURED: 0,
  AUTHORIZED: 1,
  REFUNDED: 2,
  FAILED: 3,
  CREATED: 4,
};

export const reconcilePayment = async (payment: PaymentDocument, deps: PaymentDeps) => {
  const provider = requireProvider(deps);
  if (!payment.providerOrderId) return payment;
  const orderId = payment.providerOrderId;
  const tries = await askProvider(() => provider.fetchOrderPayments(orderId), deps);
  tries.sort((a, b) => SETTLE_ORDER[a.status] - SETTLE_ORDER[b.status]);
  for (const pp of tries) {
    const current = (await Payment.findById(payment._id)) ?? payment;
    await settle(current, pp, deps);
  }
  return (
    (await Payment.findByIdAndUpdate(
      payment._id,
      { $set: { lastReconciledAt: new Date() } },
      { returnDocument: "after" },
    )) ?? payment
  );
};

export const reconcileMyPayment = async (user: AuthUser, paymentId: string, deps: PaymentDeps) =>
  toPaymentResponse(await reconcilePayment(await loadOwnPayment(user, paymentId), deps));

export const reconcilePaymentAsAdmin = async (paymentId: string, deps: PaymentDeps) => {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw notFound("Payment not found");
  return toAdminPayment(await reconcilePayment(payment, deps));
};

// ---------- 5. expiry (used by the checkout-expiry worker) ----------

// before giving the stock back, ask the provider: the customer may have paid
// and their browser never came back (closed tab, our server restarted...).
// if the provider cannot be reached the checkout still expires: nothing was
// captured, and we never capture for a closed checkout.
export const expireDueCheckout = async (
  checkoutId: string,
  deps: PaymentDeps,
  now = new Date(),
) => {
  const checkout = await Checkout.findById(checkoutId);
  if (checkout?.status !== "PENDING_PAYMENT" || checkout.expiresAt > now) return false;

  if (checkout.paymentStartedAt && deps.provider) {
    const payment = await Payment.findOne({ checkoutId });
    if (payment?.providerOrderId) {
      try {
        await reconcilePayment(payment, deps);
      } catch (error) {
        deps.logger.warn({ err: error, checkoutId }, "Could not reconcile before expiry");
      }
    }
  }
  // returns false if it was just paid, or a capture is still in progress
  return expireCheckout(checkoutId, now);
};

export const sweepDueCheckouts = (deps: PaymentDeps, now = new Date()) =>
  sweepExpiredCheckouts(now, 100, (id, at) => expireDueCheckout(id, deps, at));

// ---------- reading ----------

export const getMyPayment = async (user: AuthUser, paymentId: string) =>
  toPaymentResponse(await loadOwnPayment(user, paymentId));

export const listPayments = async (query: z.infer<typeof adminPaymentsQuerySchema>) => {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.userId) filter.userId = query.userId;
  if (query.checkoutId) filter.checkoutId = query.checkoutId;
  const [payments, total] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Payment.countDocuments(filter),
  ]);
  return { payments: payments.map(toPaymentResponse), total };
};

export const getPaymentForAdmin = async (paymentId: string) => {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw notFound("Payment not found");
  return toAdminPayment(payment);
};
