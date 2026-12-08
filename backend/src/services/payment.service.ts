import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import {
  PAYMENT_LIMITS,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  type PaymentMethod,
  type PaymentProviderName,
} from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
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
import { chooseProvider, type PaymentDeps } from "./payment-provider.service.js";
import {
  isProviderError,
  type PaymentProvider,
  type ProviderOrder,
  type ProviderPayment,
} from "./providers/payment-provider.js";

export type { PaymentDeps } from "./payment-provider.service.js";

// how a customer pays for a checkout:
//
// 1. POST /payments            -> one Payment per checkout, a provider picked by
//                                 routing (currency, country, method, health,
//                                 priority) and a provider order
// 2. the browser opens the provider's checkout and the customer pays
// 3. POST /payments/mine/:id/verify: we ask the provider what really happened
//    (checking razorpay's signature first) and only then capture and fulfil.
//
// the money is only captured while the checkout still holds the stock (the
// checkout is locked first, see captureAndFulfil). a payment that arrives after
// the checkout closed is never captured, and the bank releases the hold.
// if our server dies half way, reconcile (customer, admin or the workers) asks
// the provider again and finishes the job. a provider timeout is never read as
// a failure, and a payment only moves to another provider once the old order
// provably cannot be charged (switchPaymentProvider).

// ---------- input schemas ----------

const countrySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Country must be a 2-letter ISO code, e.g. IN");

// what the customer prefers; used to pick the provider
const routingInput = {
  method: z.enum(PAYMENT_METHODS).optional(),
  // billing country; defaults to the shipping country
  country: countrySchema.optional(),
};

export const startPaymentSchema = z.object({ checkoutId: objectIdSchema, ...routingInput });

export const switchProviderSchema = z.object(routingInput);

const providerIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_]+$/, "Invalid provider id");

// what the provider's checkout gives the browser on success.
// razorpay: razorpay_order_id, razorpay_payment_id, razorpay_signature.
// stripe: only the PaymentIntent id (stripe has no browser signature).
export const verifyPaymentSchema = z
  .object({
    providerOrderId: providerIdSchema,
    providerPaymentId: providerIdSchema.optional(),
    signature: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{64}$/i, "Invalid signature")
      .optional(),
  })
  .refine(
    (body) => (body.providerPaymentId === undefined) === (body.signature === undefined),
    "Send providerPaymentId and signature together",
  );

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
  refundedPaise: payment.refundedPaise,
  refundedAt: iso(payment.refundedAt),
  createdAt: payment.createdAt.toISOString(),
});

const toAttemptResponse = (attempt: PaymentAttemptDocument) => ({
  id: attempt._id.toString(),
  provider: attempt.provider,
  providerPaymentId: attempt.providerPaymentId,
  providerOrderId: attempt.providerOrderId,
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

// admins also see every provider order, every try and who paid
const toAdminPayment = async (payment: PaymentDocument) => ({
  ...toPaymentResponse(payment),
  userId: payment.userId.toString(),
  capturedProviderPaymentId: payment.capturedProviderPaymentId ?? null,
  lastReconciledAt: iso(payment.lastReconciledAt),
  providerOrders: payment.providerOrders.map((o) => ({
    provider: o.provider,
    orderId: o.orderId,
    status: o.status,
    createdAt: o.createdAt.toISOString(),
    abandonedAt: iso(o.abandonedAt),
  })),
  attempts: (await PaymentAttempt.find({ paymentId: payment._id }).sort({ createdAt: 1 })).map(
    toAttemptResponse,
  ),
});

// ---------- small helpers ----------

const getProvider = (deps: PaymentDeps, name: PaymentProviderName) => {
  const provider = deps.providers.get(name);
  if (!provider) {
    throw createAppError("SERVICE_UNAVAILABLE", `${name} payments are not available right now`);
  }
  return provider;
};

// a provider error seen by a request: "not sure" becomes a 503 the client can retry
export const providerFailure = (error: unknown, deps: PaymentDeps) => {
  if (!isProviderError(error)) return error;
  deps.logger.warn(
    { err: error, kind: error.kind, provider: error.provider },
    "Payment provider call failed",
  );
  return createAppError(
    "SERVICE_UNAVAILABLE",
    error.kind === "UNCERTAIN"
      ? "The payment provider is not answering. If you paid, we will confirm it shortly."
      : "The payment provider refused the request, please try again later",
    undefined,
    error,
  );
};

export const askProvider = async <T>(work: () => Promise<T>, deps: PaymentDeps): Promise<T> => {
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

// a checkout that can still be paid
const requirePayableCheckout = (checkout: CheckoutDocument | null) => {
  if (!checkout) throw notFound("Checkout not found");
  if (checkout.status === "PAID") throw conflict("This checkout is already paid");
  if (checkout.status !== "PENDING_PAYMENT") {
    throw conflict(`This checkout has ${checkout.status.toLowerCase()}, please start again`);
  }
  if (checkout.expiresAt.getTime() - Date.now() < PAYMENT_LIMITS.MIN_SECONDS_LEFT * 1000) {
    throw conflict("This checkout is about to expire, please start again");
  }
  if (checkout.totals.totalPaise < PAYMENT_LIMITS.MIN_AMOUNT_PAISE) {
    throw badRequest("Orders under 1.00 cannot be paid online");
  }
  return checkout;
};

// the best provider for a new order, or a 503 that says why there is none
const pickProvider = async (
  deps: PaymentDeps,
  checkout: CheckoutDocument,
  input: { method?: PaymentMethod; country?: string },
  exclude: PaymentProviderName[] = [],
) => {
  const result = await chooseProvider(deps, {
    currency: checkout.currency,
    country: input.country ?? checkout.shippingAddress?.country ?? null,
    method: input.method ?? null,
    exclude,
  });
  if (!result.chosen) {
    throw createAppError(
      "SERVICE_UNAVAILABLE",
      `No payment option is available for this ${checkout.currency} payment right now`,
      result.skipped.map((s) => ({ path: `providers.${s.name}`, message: s.reason })),
    );
  }
  return getProvider(deps, result.chosen);
};

// ---------- 1. start ----------

const providerCheckout = (
  payment: PaymentDocument,
  order: ProviderOrder | null,
  checkout: CheckoutDocument,
  provider: PaymentProvider,
) => ({
  payment: toPaymentResponse(payment),
  // everything the browser needs to open the provider's checkout
  providerCheckout: {
    provider: provider.name,
    key: provider.publicKey,
    orderId: payment.providerOrderId,
    // stripe.js needs it to confirm the PaymentIntent; null for razorpay
    clientSecret: order?.clientSecret ?? null,
    amountPaise: payment.amountPaise,
    currency: payment.currency,
    // close the payment window when our hold ends (razorpay checkout: `timeout`)
    timeoutSeconds: Math.max(0, Math.floor((checkout.expiresAt.getTime() - Date.now()) / 1000)),
  },
});

const orderInput = (payment: PaymentDocument, deps: PaymentDeps, now: Date) => {
  const ids = { checkoutId: payment.checkoutId.toString(), paymentId: payment._id.toString() };
  return {
    amountPaise: payment.amountPaise,
    currency: payment.currency,
    receipt: ids.paymentId,
    notes: ids,
    // a bit longer than our hold, so a payment made in time can still be captured
    captureWithinMinutes: deps.config.checkout.ttlMinutes + 15,
    idempotencyKey: `order-${ids.paymentId}-${String(now.getTime())}`,
  };
};

const checkOrderAmount = (payment: PaymentDocument, order: ProviderOrder, deps: PaymentDeps) => {
  if (order.amountPaise !== payment.amountPaise || order.currency !== payment.currency) {
    deps.logger.error(
      { paymentId: payment._id.toString(), providerOrderId: order.id },
      "Provider order amount mismatch",
    );
    throw createAppError("INTERNAL_ERROR", "Could not prepare the payment");
  }
};

// creates the provider order once. a claim on the payment stops two requests
// from creating two orders; an order the customer never sees can never be paid.
const createProviderOrder = async (
  payment: PaymentDocument,
  provider: PaymentProvider,
  deps: PaymentDeps,
): Promise<{ payment: PaymentDocument; order: ProviderOrder | null }> => {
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
    // the provider may have been re-routed since the payment was created
    { $set: { orderClaimedAt: now, provider: provider.name } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const fresh = await Payment.findById(payment._id);
    if (fresh?.providerOrderId) return { payment: fresh, order: null };
    throw conflict("Your payment is being prepared, please try again in a moment");
  }

  let order: ProviderOrder;
  try {
    order = await provider.createOrder(orderInput(claimed, deps, now));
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
  checkOrderAmount(claimed, order, deps);

  const updated = await runInTransaction(async (session) => {
    const saved = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        providerOrderId: null,
        status: mongoose.trusted({ $in: statusesThatCanBecome("PENDING") }),
      },
      {
        $set: { providerOrderId: order.id, status: "PENDING", orderClaimedAt: null },
        $push: {
          providerOrders: { provider: provider.name, orderId: order.id, createdAt: now },
        },
      },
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
  return { payment: updated, order };
};

export const startPayment = async (
  user: AuthUser,
  input: z.infer<typeof startPaymentSchema>,
  deps: PaymentDeps,
) => {
  if (deps.providers.size === 0) {
    throw createAppError("SERVICE_UNAVAILABLE", "Online payments are not configured");
  }
  const checkout = requirePayableCheckout(
    await Checkout.findOne({ _id: input.checkoutId, userId: user.id }),
  );

  // one payment per checkout (unique index): a second call gets the same one
  let payment = await Payment.findOne({ checkoutId: checkout._id });
  if (!payment) {
    const provider = await pickProvider(deps, checkout, input);
    try {
      payment = await Payment.create({
        checkoutId: checkout._id,
        userId: user.id,
        provider: provider.name,
        amountPaise: checkout.totals.totalPaise,
        currency: checkout.currency,
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      payment = await Payment.findOne({ checkoutId: checkout._id });
    }
    if (!payment) throw new Error("payment was not created");
  }
  if (!checkout.paymentId) {
    await Checkout.updateOne({ _id: checkout._id }, { $set: { paymentId: payment._id } });
  }

  if (payment.status === "CAPTURED") throw conflict("This checkout is already paid");
  if (payment.status === "AUTHORIZED") throw conflict("Your payment is being confirmed");
  if (payment.status === "CANCELLED") {
    throw conflict("This checkout has closed, please start again");
  }

  if (!payment.providerOrderId) {
    // nothing can have been paid yet, so the provider may be picked again
    // (the previous one may be down now)
    const provider = await pickProvider(deps, checkout, input);
    const created = await createProviderOrder(payment, provider, deps);
    payment = created.payment;
    if (created.order) return providerCheckout(payment, created.order, checkout, provider);
  }

  // an order exists: hand out the same one (stripe needs its client secret again)
  const provider = getProvider(deps, payment.provider);
  const orderId = payment.providerOrderId ?? "";
  const order = provider.capabilities.clientSecret
    ? await askProvider(() => provider.fetchOrder(orderId), deps)
    : null;
  return providerCheckout(payment, order, checkout, provider);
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
  // authorised but not captured (checkout closed, order abandoned, wrong amount...)
  | "NOT_CAPTURED"
  // captured by the provider for a checkout that had already closed
  | "REFUND_REQUIRED"
  | "IGNORED";

const saveAttempt = (
  payment: PaymentDocument,
  pp: ProviderPayment,
  provider: PaymentProviderName,
  now: Date,
) =>
  PaymentAttempt.findOneAndUpdate(
    { providerPaymentId: pp.id },
    {
      $setOnInsert: {
        paymentId: payment._id,
        checkoutId: payment.checkoutId,
        provider,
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

// money was taken that we cannot honour: it must go back (refunds: phase 7)
const flagRefund = async (
  payment: PaymentDocument,
  pp: ProviderPayment,
  reason: string,
  session: ClientSession,
) => {
  await PaymentAttempt.updateOne(
    { providerPaymentId: pp.id },
    { $set: { refundRequired: true, notCapturedReason: reason } },
    { session },
  );
  await outbox(
    "payment.refund_required",
    payment._id.toString(),
    {
      providerPaymentId: pp.id,
      amountPaise: pp.amountPaise,
      currency: pp.currency,
      feePaise: pp.feePaise,
      reason,
    },
    session,
  );
};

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
    const byId = new Map(products.map((p) => [p._id.toString(), p.digital]));
    // access days count from the payment
    const paidAt = new Date();
    await DownloadGrant.create(
      digital.map(({ order, item }) => {
        const product = byId.get(item.productId.toString());
        const days = product?.accessDays ?? null;
        return {
          orderId: order._id,
          orderItemId: item._id,
          customerId: order.customerId,
          productId: item.productId,
          downloadLimit: product?.downloadLimit ?? null,
          expiresAt: days ? new Date(paidAt.getTime() + days * 86_400_000) : null,
        };
      }),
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
    // already ours: also after a partial refund, when the status has moved on
    if (fresh?.capturedProviderPaymentId === pp.id) return "CAPTURED";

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
      await flagRefund(payment, pp, rightAmount ? "CHECKOUT_CLOSED" : "AMOUNT_MISMATCH", session);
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
        provider: payment.provider,
        providerPaymentId: pp.id,
        amountPaise: pp.amountPaise,
        currency: pp.currency,
        // the ledger books it as the platform's expense (null = not known yet)
        feePaise: pp.feePaise,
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
  const provider = getProvider(deps, payment.provider);

  // 1. lock the checkout to this try. while locked it cannot expire, be
  //    cancelled, be replaced or switch provider, so the stock we charge for
  //    stays ours. the payment must still be on this provider order.
  const notLocked = new Error("not locked");
  const locked = await runInTransaction(async (session) => {
    const now = new Date();
    const moved = await Payment.updateOne(
      {
        _id: payment._id,
        providerOrderId: pp.orderId,
        // AUTHORIZED too: a capture that was interrupted is picked up again
        status: mongoose.trusted({ $in: [...statusesThatCanBecome("AUTHORIZED"), "AUTHORIZED"] }),
      },
      { $set: { status: "AUTHORIZED", authorizedAt: now, method: pp.method } },
      { session },
    );
    if (moved.matchedCount !== 1) return false;
    const checkout = await Checkout.findOneAndUpdate(
      {
        _id: payment.checkoutId,
        status: "PENDING_PAYMENT",
        capturingProviderPaymentId: mongoose.trusted({ $in: [null, pp.id] }),
      },
      { $set: { capturingProviderPaymentId: pp.id } },
      { session, returnDocument: "after" },
    );
    // undo the payment change too
    if (!checkout) throw notLocked;
    return true;
  }).catch((error: unknown) => {
    if (error === notLocked) return false;
    throw error;
  });
  if (!locked) {
    const fresh = await Payment.findById(payment._id);
    if (fresh?.status === "CAPTURED" && fresh.capturedProviderPaymentId === pp.id) {
      return "CAPTURED";
    }
    const checkout = await Checkout.findById(payment.checkoutId);
    let reason = "CHECKOUT_CLOSED";
    if (fresh?.providerOrderId !== pp.orderId) reason = "ORDER_ABANDONED";
    else if (checkout?.status === "PENDING_PAYMENT") reason = "ANOTHER_PAYMENT_IN_PROGRESS";
    await noteNotCaptured(pp.id, reason);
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
  await saveAttempt(payment, captured, provider.name, new Date());
  return fulfil(payment, captured);
};

// a try on an order the customer switched away from: never captured
const settleAbandoned = async (payment: PaymentDocument, pp: ProviderPayment) => {
  if (pp.status === "AUTHORIZED") {
    await noteNotCaptured(pp.id, "ORDER_ABANDONED");
    return "NOT_CAPTURED";
  }
  if (pp.status === "CAPTURED") {
    const attempt = await PaymentAttempt.findOne({ providerPaymentId: pp.id });
    if (attempt?.refundRequired) return "REFUND_REQUIRED";
    await runInTransaction((session) => flagRefund(payment, pp, "ORDER_ABANDONED", session));
    return "REFUND_REQUIRED";
  }
  return "IGNORED";
};

// brings our records in line with one provider payment and acts on it
const settle = async (
  payment: PaymentDocument,
  pp: ProviderPayment,
  deps: PaymentDeps,
): Promise<Outcome> => {
  const isCurrent = pp.orderId !== null && pp.orderId === payment.providerOrderId;
  const order = payment.providerOrders.find((o) => o.orderId === pp.orderId);
  if (!isCurrent && !order) {
    deps.logger.warn(
      { paymentId: payment._id.toString(), providerPaymentId: pp.id },
      "Provider payment belongs to another order, ignored",
    );
    return "IGNORED";
  }
  const now = new Date();
  await saveAttempt(payment, pp, order?.provider ?? payment.provider, now);
  if (!isCurrent) return settleAbandoned(payment, pp);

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
      // refunds are tracked by the refund engine (refund.service), not here
      return "IGNORED";
  }
};

// successes first, so a failed try never hides a good one
const SETTLE_ORDER: Record<ProviderPayment["status"], number> = {
  CAPTURED: 0,
  AUTHORIZED: 1,
  REFUNDED: 2,
  FAILED: 3,
  CREATED: 4,
};

const settleAll = async (payment: PaymentDocument, tries: ProviderPayment[], deps: PaymentDeps) => {
  const outcomes: Outcome[] = [];
  for (const pp of [...tries].sort((a, b) => SETTLE_ORDER[a.status] - SETTLE_ORDER[b.status])) {
    const current = (await Payment.findById(payment._id)) ?? payment;
    outcomes.push(await settle(current, pp, deps));
  }
  return outcomes;
};

// ---------- 3. verify (browser came back) ----------

const answerFor = (outcomes: Outcome[], payment: PaymentDocument) => {
  if (payment.status === "CAPTURED") return toPaymentResponse(payment);
  if (outcomes.includes("REFUND_REQUIRED")) {
    throw conflict(
      "This checkout closed before your payment arrived. The amount will be refunded.",
    );
  }
  if (outcomes.includes("NOT_CAPTURED")) {
    throw conflict(
      "We could not confirm this payment (the checkout may have closed). You were not charged; your bank will release the amount.",
    );
  }
  return toPaymentResponse(payment);
};

export const verifyPayment = async (
  user: AuthUser,
  paymentId: string,
  input: z.infer<typeof verifyPaymentSchema>,
  deps: PaymentDeps,
) => {
  const payment = await loadOwnPayment(user, paymentId);
  if (!payment.providerOrderId || input.providerOrderId !== payment.providerOrderId) {
    throw badRequest("This payment does not belong to this checkout");
  }
  const provider = getProvider(deps, payment.provider);

  let outcomes: Outcome[];
  if (input.providerPaymentId && input.signature) {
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
    const providerPaymentId = input.providerPaymentId;
    const pp = await askProvider(() => provider.fetchPayment(providerPaymentId), deps);
    outcomes = [await settle(payment, pp, deps)];
  } else {
    // no signature (stripe): ask the provider for every try on this order
    const orderId = payment.providerOrderId;
    const tries = await askProvider(() => provider.fetchOrderPayments(orderId), deps);
    outcomes = await settleAll(payment, tries, deps);
  }

  const fresh = await Payment.findById(payment._id);
  if (!fresh) throw notFound("Payment not found");
  return answerFor(outcomes, fresh);
};

// ---------- 4. reconcile (ask the provider for every try) ----------

// the current order must be answered (or this throws a 503); abandoned ones are
// checked too, so money paid on them is never missed
export const reconcilePayment = async (payment: PaymentDocument, deps: PaymentDeps) => {
  // the current order first; payments from before phase 6 have no history list
  const orders = payment.providerOrders.map((o) => ({ provider: o.provider, orderId: o.orderId }));
  if (payment.providerOrderId && !orders.some((o) => o.orderId === payment.providerOrderId)) {
    orders.push({ provider: payment.provider, orderId: payment.providerOrderId });
  }
  orders.sort(
    (a, b) =>
      Number(b.orderId === payment.providerOrderId) - Number(a.orderId === payment.providerOrderId),
  );

  const outcomes: Outcome[] = [];
  for (const order of orders) {
    const isCurrent = order.orderId === payment.providerOrderId;
    const provider = deps.providers.get(order.provider);
    if (!provider) {
      if (isCurrent) getProvider(deps, order.provider);
      continue;
    }
    let tries: ProviderPayment[];
    try {
      tries = await provider.fetchOrderPayments(order.orderId);
    } catch (error) {
      if (isCurrent) throw providerFailure(error, deps);
      deps.logger.warn({ err: error, orderId: order.orderId }, "Could not check an old order");
      continue;
    }
    outcomes.push(...(await settleAll(payment, tries, deps)));
  }
  const fresh =
    (await Payment.findByIdAndUpdate(
      payment._id,
      { $set: { lastReconciledAt: new Date() } },
      { returnDocument: "after" },
    )) ?? payment;
  return { payment: fresh, outcomes };
};

export const reconcileMyPayment = async (user: AuthUser, paymentId: string, deps: PaymentDeps) =>
  toPaymentResponse((await reconcilePayment(await loadOwnPayment(user, paymentId), deps)).payment);

export const reconcilePaymentAsAdmin = async (paymentId: string, deps: PaymentDeps) => {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw notFound("Payment not found");
  return toAdminPayment((await reconcilePayment(payment, deps)).payment);
};

// ---------- 5. switching provider (gateway fallback) ----------

const UNSURE_OF_OLD_ORDER =
  "We cannot confirm yet whether your last payment attempt went through, so we cannot switch payment method. Please try again shortly.";

// moves an unpaid payment to another provider, but only once we KNOW the old
// order cannot charge the customer: the old provider must answer, show no try in
// flight, and close the order where it can. if it cannot be closed (razorpay),
// anything paid on it later is never captured (and flagged for refund if the
// provider captured it by itself).
export const switchPaymentProvider = async (
  user: AuthUser,
  paymentId: string,
  input: z.infer<typeof switchProviderSchema>,
  deps: PaymentDeps,
) => {
  const payment = await loadOwnPayment(user, paymentId);
  const checkout = requirePayableCheckout(await Checkout.findById(payment.checkoutId));
  if (!payment.providerOrderId) throw conflict("This payment has not started yet");
  if (payment.status !== "PENDING" && payment.status !== "FAILED") {
    throw conflict(
      payment.status === "AUTHORIZED"
        ? "Your payment is being confirmed"
        : `This payment is ${payment.status.toLowerCase()}`,
    );
  }
  const oldProvider = getProvider(deps, payment.provider);
  const oldOrderId = payment.providerOrderId;

  // 1. what happened on the old order? an unclear answer stops everything
  let tries: ProviderPayment[];
  try {
    tries = await oldProvider.fetchOrderPayments(oldOrderId);
  } catch (error) {
    if (isProviderError(error)) throw conflict(UNSURE_OF_OLD_ORDER);
    throw error;
  }
  await settleAll(payment, tries, deps);
  const settled = await Payment.findById(payment._id);
  if (settled?.status === "CAPTURED") throw conflict("Your payment has just gone through");
  if (settled?.status !== "PENDING" && settled?.status !== "FAILED") {
    throw conflict("Your payment is being confirmed");
  }
  if (tries.some((t) => t.status === "CREATED" || t.status === "AUTHORIZED")) {
    throw conflict("A payment attempt is still in progress, please finish or wait for it");
  }

  // 2. close the old order where the provider can, so nothing more can be paid on it
  if (oldProvider.capabilities.cancelOrder) {
    try {
      await oldProvider.cancelOrder(oldOrderId);
    } catch (error) {
      if (isProviderError(error)) throw conflict(UNSURE_OF_OLD_ORDER);
      throw error;
    }
  }

  // 3. another provider, and a new order there
  const provider = await pickProvider(deps, checkout, input, [payment.provider]);
  const now = new Date();
  const order = await askProvider(() => provider.createOrder(orderInput(payment, deps, now)), deps);
  checkOrderAmount(payment, order, deps);

  // 4. swap, only if nothing changed meanwhile (a capture would have moved the status)
  const swapped = await runInTransaction(async (session) => {
    const moved = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        providerOrderId: oldOrderId,
        status: mongoose.trusted({ $in: ["PENDING", "FAILED"] }),
      },
      {
        $set: { provider: provider.name, providerOrderId: order.id, status: "PENDING" },
        $push: {
          providerOrders: { provider: provider.name, orderId: order.id, createdAt: now },
        },
      },
      { session, returnDocument: "after" },
    );
    if (!moved) return null;
    await Payment.updateOne(
      { _id: payment._id, "providerOrders.orderId": oldOrderId },
      {
        $set: { "providerOrders.$.status": "ABANDONED", "providerOrders.$.abandonedAt": now },
      },
      { session },
    );
    await outbox(
      "payment.provider_switched",
      payment._id.toString(),
      { from: oldProvider.name, to: provider.name, oldOrderId, newOrderId: order.id },
      session,
    );
    return Payment.findById(payment._id, null, { session });
  });
  if (!swapped) throw conflict("Your payment changed while switching, please check it again");
  return providerCheckout(swapped, order, checkout, provider);
};

// ---------- 6. background recovery (used by the workers) ----------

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

  const payment = checkout.paymentStartedAt ? await Payment.findOne({ checkoutId }) : null;
  if (payment?.providerOrderId) {
    try {
      await reconcilePayment(payment, deps);
    } catch (error) {
      deps.logger.warn({ err: error, checkoutId }, "Could not reconcile before expiry");
    }
  }
  // false if it was just paid, or a capture is still in progress
  const expired = await expireCheckout(checkoutId, now);

  // close the provider order too where possible, so the customer's bank
  // releases any authorisation now instead of in a few days
  const provider = payment ? deps.providers.get(payment.provider) : undefined;
  if (expired && payment?.providerOrderId && provider?.capabilities.cancelOrder) {
    const orderId = payment.providerOrderId;
    await provider.cancelOrder(orderId).catch((error: unknown) => {
      deps.logger.warn({ err: error, orderId }, "Could not cancel the provider order");
    });
  }
  return expired;
};

export const sweepDueCheckouts = (deps: PaymentDeps, now = new Date()) =>
  sweepExpiredCheckouts(now, 100, (id, at) => expireDueCheckout(id, deps, at));

// captures whose answer was lost (timeout, crash) are finished here instead of
// waiting for the checkout to expire
export const reconcileStuckPayments = async (
  deps: PaymentDeps,
  now = new Date(),
  olderThanMs = 60_000,
  batchSize = 50,
) => {
  const stuck = await Payment.find({
    status: "AUTHORIZED",
    authorizedAt: mongoose.trusted({ $lte: new Date(now.getTime() - olderThanMs) }),
  })
    .sort({ authorizedAt: 1 })
    .limit(batchSize);
  let captured = 0;
  for (const payment of stuck) {
    try {
      const { payment: fresh } = await reconcilePayment(payment, deps);
      if (fresh.status === "CAPTURED") captured += 1;
    } catch (error) {
      deps.logger.warn({ err: error, paymentId: payment._id.toString() }, "Reconcile failed");
    }
  }
  return captured;
};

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
