import { randomBytes } from "node:crypto";
import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import { CHECKOUT_LIMITS, type CurrencyCode } from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import { BookingSlot } from "../models/booking-slot.model.js";
import { Booking } from "../models/booking.model.js";
import { Checkout, type CheckoutDocument } from "../models/checkout.model.js";
import { Coupon, type CouponDocument } from "../models/coupon.model.js";
import { InventoryReservation } from "../models/inventory-reservation.model.js";
import { Order, type OrderDocument } from "../models/order.model.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { Payment } from "../models/payment.model.js";
import { Product, type ProductDocument } from "../models/product.model.js";
import { Store } from "../models/store.model.js";
import {
  badRequest,
  conflict,
  createAppError,
  isDuplicateKeyError,
  notFound,
} from "../utils/errors.js";
import {
  couponDiscount,
  priceOrder,
  resolveCommissionBps,
  sumOrderTotals,
  type OrderTotals,
  type PricedLine,
} from "../utils/pricing.js";
import { objectIdSchema } from "../utils/validation.js";
import type { AuthUser } from "./auth.service.js";
import { loadPricedCart } from "./cart.service.js";
import { loadActiveCommissionRules } from "./commission.service.js";
import { couponCodeSchema } from "./coupon.service.js";
import { toCustomerOrder } from "./order.service.js";

// what checkout needs from outside (built once in app.ts)
export interface CheckoutDeps {
  config: AppConfig;
  logger: Logger;
  // asks the job queue to expire this checkout at `expiresAt` (see jobs/)
  scheduleExpiry: (checkoutId: string, expiresAt: Date) => Promise<void>;
}

// ---------- input schemas ----------

const shippingAddressSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9]{8,15}$/, "Phone must be 8-15 digits, optionally starting with +"),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().min(3).max(20),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Country must be a 2-letter ISO code, e.g. IN"),
});

// prices are never accepted here: everything is read from the database
export const previewCheckoutSchema = z.object({
  couponCodes: z
    .array(couponCodeSchema)
    .max(CHECKOUT_LIMITS.COUPONS_PER_CHECKOUT)
    .default([])
    .refine((codes) => new Set(codes).size === codes.length, "Each coupon code only once"),
});

export const createCheckoutSchema = previewCheckoutSchema.extend({
  // required when the cart has physical items
  shippingAddress: shippingAddressSchema.optional(),
});

export const checkoutParamsSchema = z.object({ id: objectIdSchema });

type ShippingAddress = z.infer<typeof shippingAddressSchema>;

// ---------- building the quote ----------

interface QuoteItem {
  product: ProductDocument;
  sku: string | null;
  variantTitle: string | null;
  slotStart: Date | null;
  slotEnd: Date | null;
  quantity: number;
  unitPricePaise: number;
  taxRateBps: number;
  commissionBps: number;
  shippingPaise: number;
  pricing: PricedLine;
}

interface QuoteOrder {
  storeId: string;
  storeName: string;
  sellerId: string;
  coupon: CouponDocument | null;
  items: QuoteItem[];
  totals: OrderTotals;
}

const conflictWithDetails = (message: string, details: { path: string; message: string }[]) =>
  createAppError("CONFLICT", message, details);

// checks a coupon can be used right now (usage is checked again atomically when
// it is reserved, this only gives a clear error early)
const couponProblem = (coupon: CouponDocument, currency: CurrencyCode, now: Date) => {
  if (!coupon.active) return "is no longer active";
  if (coupon.startsAt > now) return "is not valid yet";
  if (coupon.expiresAt && coupon.expiresAt <= now) return "has expired";
  if (coupon.currency !== currency) return `is for ${coupon.currency} orders`;
  if (coupon.usageLimit !== null && coupon.usageLimit !== undefined) {
    if (coupon.used >= coupon.usageLimit) return "has been fully used";
  }
  return null;
};

// prices the user's cart from the database, split into one order per store.
// used by the preview and (inside the transaction) by checkout itself.
const buildQuote = async (
  user: AuthUser,
  couponCodes: string[],
  config: AppConfig,
  session?: ClientSession,
) => {
  const loaded = await loadPricedCart(user.id, session);
  if (!loaded) throw badRequest("Your cart is empty");
  const { priced, products, currency } = loaded;

  const problems = priced.items
    .filter((line) => line.issue !== null)
    .map((line) => ({ path: `items.${line.id}`, message: `${line.title}: ${line.issue ?? ""}` }));
  for (const line of priced.items) {
    if (products.get(line.productId)?.ownerUserId.toString() === user.id) {
      problems.push({ path: `items.${line.id}`, message: "You cannot buy from your own store" });
    }
  }
  if (problems.length > 0) {
    throw conflictWithDetails("Some items in your cart need attention", problems);
  }

  const now = new Date();
  const storeIds = [...new Set(priced.items.map((line) => line.storeId ?? ""))];
  const [stores, rules, coupons] = await Promise.all([
    Store.find({ _id: mongoose.trusted({ $in: storeIds }) }, null, { session }),
    loadActiveCommissionRules(session),
    couponCodes.length > 0
      ? Coupon.find({ code: mongoose.trusted({ $in: couponCodes }) }, null, { session })
      : Promise.resolve([]),
  ]);
  const storeNames = new Map(stores.map((s) => [s._id.toString(), s.name]));

  // at most one coupon per store, and only for stores in the cart
  const couponByStore = new Map<string, CouponDocument>();
  for (const code of couponCodes) {
    const coupon = coupons.find((c) => c.code === code);
    if (!coupon) throw badRequest(`Coupon ${code} does not exist`);
    const problem = couponProblem(coupon, currency, now);
    if (problem) throw badRequest(`Coupon ${code} ${problem}`);
    const storeId = coupon.storeId.toString();
    if (!storeIds.includes(storeId)) {
      throw badRequest(`Coupon ${code} is for a store that is not in your cart`);
    }
    if (couponByStore.has(storeId)) throw badRequest("Only one coupon per store");
    couponByStore.set(storeId, coupon);
  }

  const orders: QuoteOrder[] = storeIds.map((storeId) => {
    const lines = priced.items.filter((line) => line.storeId === storeId);
    const items = lines.map((line) => {
      const product = products.get(line.productId);
      if (!product) throw conflict("A product in your cart is no longer available");
      return {
        product,
        sku: line.sku,
        variantTitle: line.variantTitle,
        slotStart: line.slotStart ? new Date(line.slotStart) : null,
        slotEnd: line.slotEnd ? new Date(line.slotEnd) : null,
        quantity: line.quantity,
        unitPricePaise: line.unitPricePaise,
        taxRateBps: product.taxRateBps,
        commissionBps: resolveCommissionBps(
          rules,
          { sellerId: product.sellerId.toString(), category: product.category },
          config.checkout.defaultCommissionBps,
        ),
        // flat charge per physical line
        shippingPaise: product.physical?.shipping?.chargePaise ?? 0,
      };
    });

    const subtotal = items.reduce((sum, item) => sum + item.unitPricePaise * item.quantity, 0);
    const coupon = couponByStore.get(storeId) ?? null;
    let discountPaise = 0;
    if (coupon) {
      const result = couponDiscount(
        {
          code: coupon.code,
          kind: coupon.kind,
          percentBps: coupon.percentBps ?? null,
          maxDiscountPaise: coupon.maxDiscountPaise ?? null,
          amountPaise: coupon.amountPaise ?? null,
          minOrderPaise: coupon.minOrderPaise,
        },
        subtotal,
        currency,
      );
      if ("problem" in result) throw badRequest(result.problem);
      discountPaise = result.discountPaise;
    }

    const orderPricing = priceOrder(items, discountPaise, currency);
    const first = items[0];
    return {
      storeId,
      storeName: storeNames.get(storeId) ?? "Store",
      sellerId: first ? first.product.sellerId.toString() : "",
      coupon,
      items: items.map((item, index) => {
        const pricing = orderPricing.lines[index];
        if (!pricing) throw new Error("pricing line missing");
        return { ...item, pricing };
      }),
      totals: orderPricing.totals,
    };
  });

  return {
    currency,
    orders,
    totals: sumOrderTotals(
      orders.map((o) => o.totals),
      currency,
    ),
    requiresShippingAddress: orders.some((o) => o.items.some((i) => i.product.type === "PHYSICAL")),
  };
};

type Quote = Awaited<ReturnType<typeof buildQuote>>;

// what the customer sees: no commission, no seller net
const customerTotals = (totals: OrderTotals) => ({
  itemsSubtotalPaise: totals.itemsSubtotalPaise,
  discountPaise: totals.discountPaise,
  shippingPaise: totals.shippingPaise,
  taxPaise: totals.taxPaise,
  totalPaise: totals.totalPaise,
});

const toPreview = (quote: Quote) => ({
  currency: quote.currency,
  requiresShippingAddress: quote.requiresShippingAddress,
  orders: quote.orders.map((order) => ({
    storeId: order.storeId,
    storeName: order.storeName,
    coupon: order.coupon
      ? { code: order.coupon.code, discountPaise: order.totals.discountPaise }
      : null,
    items: order.items.map((item) => ({
      productId: item.product._id.toString(),
      type: item.product.type,
      title: item.product.title,
      sku: item.sku,
      variantTitle: item.variantTitle,
      slotStart: item.slotStart ? item.slotStart.toISOString() : null,
      slotEnd: item.slotEnd ? item.slotEnd.toISOString() : null,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      discountPaise: item.pricing.discountPaise,
      lineTotalPaise: item.pricing.netPaise,
      taxRateBps: item.taxRateBps,
      taxPaise: item.pricing.taxPaise,
      shippingPaise: item.shippingPaise,
    })),
    totals: customerTotals(order.totals),
  })),
  totals: customerTotals(quote.totals),
});

const toCheckoutResponse = (checkout: CheckoutDocument, orders: OrderDocument[]) => ({
  id: checkout._id.toString(),
  status: checkout.status,
  currency: checkout.currency,
  couponCodes: checkout.couponCodes,
  totals: customerTotals(checkout.totals),
  expiresAt: checkout.expiresAt.toISOString(),
  createdAt: checkout.createdAt.toISOString(),
  closedAt: checkout.closedAt ? checkout.closedAt.toISOString() : null,
  paymentId: checkout.paymentId ? checkout.paymentId.toString() : null,
  paidAt: checkout.paidAt ? checkout.paidAt.toISOString() : null,
  orders: orders.map(toCustomerOrder),
});

// ---------- preview ----------

export const previewCheckout = async (user: AuthUser, couponCodes: string[], config: AppConfig) =>
  toPreview(await buildQuote(user, couponCodes, config));

// ---------- holding stock, slots and coupons ----------

// one conditional update: only matches while enough units are available, so two
// checkouts can never take the same last unit
const holdStock = async (item: QuoteItem, session: ClientSession) => {
  const result = await Product.updateOne(
    {
      _id: item.product._id,
      status: "PUBLISHED",
      storeVisible: true,
      "physical.variants": mongoose.trusted({
        $elemMatch: { sku: item.sku, available: { $gte: item.quantity } },
      }),
    },
    {
      $inc: {
        "physical.variants.$.reserved": item.quantity,
        "physical.variants.$.available": -item.quantity,
      },
    },
    { session },
  );
  if (result.modifiedCount !== 1) {
    throw conflict(`${item.product.title} (${item.sku ?? ""}) just sold out, update your cart`);
  }
};

// make sure the slot's counter exists, then take one place only while
// booked < capacity (one atomic update, so a slot is never overbooked)
const holdSlot = async (item: QuoteItem, session: ClientSession) => {
  const capacity = item.product.service?.capacity ?? 0;
  const key = { productId: item.product._id, slotStart: item.slotStart };
  await BookingSlot.updateOne(key, { $setOnInsert: { booked: 0 } }, { upsert: true, session });
  const result = await BookingSlot.updateOne(
    { ...key, booked: mongoose.trusted({ $lt: capacity }) },
    { $inc: { booked: 1 } },
    { session },
  );
  if (result.modifiedCount !== 1) {
    throw conflict(`${item.product.title}: this time slot was just booked, pick another one`);
  }
};

// counts one use of the coupon, only while uses are left
const holdCoupon = async (coupon: CouponDocument, session: ClientSession) => {
  const result = await Coupon.updateOne(
    {
      _id: coupon._id,
      active: true,
      $expr: mongoose.trusted({
        $or: [{ $eq: ["$usageLimit", null] }, { $lt: ["$used", "$usageLimit"] }],
      }),
    },
    { $inc: { used: 1 } },
    { session },
  );
  if (result.modifiedCount !== 1) throw conflict(`Coupon ${coupon.code} has been fully used`);
};

// ---------- releasing (cancel / expire) ----------

type CloseReason = "EXPIRED" | "CANCELLED";

// gives back everything a checkout holds and closes it with its orders.
// safe to run twice: the first step only matches an open checkout, and every
// hold flips HELD -> RELEASED before its units are returned.
// a checkout whose payment is being captured is never released (it returns null).
export const releaseCheckout = async (
  filter: Record<string, unknown>,
  reason: CloseReason,
  now: Date,
  session: ClientSession,
) => {
  const checkout = await Checkout.findOneAndUpdate(
    { ...filter, status: "PENDING_PAYMENT", capturingProviderPaymentId: null },
    { $set: { status: reason, closedAt: now } },
    { session, returnDocument: "after" },
  );
  if (!checkout) return null;
  const checkoutId = checkout._id;
  const release = { status: "RELEASED", releasedAt: now, releaseReason: reason };

  // a payment that was not taken yet can never be taken now: we only capture
  // while the checkout is open (an authorisation alone is released by the bank)
  await Payment.updateOne(
    { checkoutId, status: mongoose.trusted({ $in: ["CREATED", "PENDING", "FAILED"] }) },
    { $set: { status: "CANCELLED", cancelledAt: now } },
    { session },
  );

  await Order.updateMany(
    { checkoutId, status: "PENDING_PAYMENT" },
    { $set: { status: reason, closedAt: now } },
    { session },
  );

  for (const hold of await InventoryReservation.find({ checkoutId, status: "HELD" }, null, {
    session,
  })) {
    const flipped = await InventoryReservation.updateOne(
      { _id: hold._id, status: "HELD" },
      { $set: release },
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
          "physical.variants.$.available": hold.quantity,
        },
      },
      { session },
    );
  }

  for (const booking of await Booking.find({ checkoutId, status: "HELD" }, null, { session })) {
    const flipped = await Booking.updateOne(
      { _id: booking._id, status: "HELD" },
      { $set: release },
      { session },
    );
    if (flipped.modifiedCount !== 1) continue;
    await BookingSlot.updateOne(
      {
        productId: booking.productId,
        slotStart: booking.slotStart,
        booked: mongoose.trusted({ $gte: 1 }),
      },
      { $inc: { booked: -1 } },
      { session },
    );
  }

  for (const code of checkout.couponCodes) {
    await Coupon.updateOne(
      { code, used: mongoose.trusted({ $gte: 1 }) },
      { $inc: { used: -1 } },
      { session },
    );
  }

  await OutboxEvent.create(
    [
      {
        type: `checkout.${reason.toLowerCase()}`,
        aggregateType: "Checkout",
        aggregateId: checkoutId.toString(),
        payload: { userId: checkout.userId.toString() },
      },
    ],
    { session },
  );
  return checkout;
};

// ---------- create ----------

const orderNumber = () => `PF-${randomBytes(5).toString("hex").toUpperCase()}`;

export const createCheckout = async (
  user: AuthUser,
  input: z.infer<typeof createCheckoutSchema>,
  deps: CheckoutDeps,
) => {
  let result: { checkout: CheckoutDocument; orders: OrderDocument[] };
  try {
    // mongoose may run this function again on a transient error, so everything
    // (ids, times) is created inside it
    result = await runInTransaction(async (session) => {
      const now = new Date();

      // only one open checkout per user: starting again replaces the old one,
      // unless its payment is being confirmed right now
      const open = await Checkout.findOne({ userId: user.id, status: "PENDING_PAYMENT" }, null, {
        session,
      });
      if (open?.capturingProviderPaymentId) {
        throw conflict("Your payment for the current checkout is being confirmed, please wait");
      }
      await releaseCheckout({ userId: user.id }, "CANCELLED", now, session);

      const quote = await buildQuote(user, input.couponCodes, deps.config, session);
      if (quote.requiresShippingAddress && !input.shippingAddress) {
        throw badRequest("A shipping address is needed for physical items");
      }
      const shippingAddress: ShippingAddress | null = quote.requiresShippingAddress
        ? (input.shippingAddress ?? null)
        : null;

      const expiresAt = new Date(now.getTime() + deps.config.checkout.ttlMinutes * 60_000);
      const checkoutId = new mongoose.Types.ObjectId();
      const orderDocs = [];
      // each order line gets its id up front, so a booking can point at its line
      const lineIds = new Map<object, mongoose.Types.ObjectId>();
      const lineId = (item: object) => {
        let id = lineIds.get(item);
        if (!id) {
          id = new mongoose.Types.ObjectId();
          lineIds.set(item, id);
        }
        return id;
      };

      for (const order of quote.orders) {
        const orderId = new mongoose.Types.ObjectId();
        if (order.coupon) await holdCoupon(order.coupon, session);

        for (const item of order.items) {
          if (item.product.type === "PHYSICAL" && item.sku) {
            await holdStock(item, session);
            await InventoryReservation.create(
              [
                {
                  checkoutId,
                  orderId,
                  productId: item.product._id,
                  sku: item.sku,
                  quantity: item.quantity,
                  expiresAt,
                },
              ],
              { session },
            );
          } else if (item.product.type === "SERVICE" && item.slotStart && item.slotEnd) {
            await holdSlot(item, session);
            await Booking.create(
              [
                {
                  checkoutId,
                  orderId,
                  orderItemId: lineId(item),
                  customerId: user.id,
                  sellerId: item.product.sellerId,
                  storeId: item.product.storeId,
                  productId: item.product._id,
                  slotStart: item.slotStart,
                  slotEnd: item.slotEnd,
                  expiresAt,
                },
              ],
              { session },
            );
          }
          // digital items need no hold: there is no stock to run out of
        }

        orderDocs.push({
          _id: orderId,
          orderNumber: orderNumber(),
          checkoutId,
          customerId: user.id,
          sellerId: order.sellerId,
          storeId: order.storeId,
          storeName: order.storeName,
          currency: quote.currency,
          status: "PENDING_PAYMENT" as const,
          items: order.items.map((item) => ({
            _id: lineId(item),
            productId: item.product._id,
            type: item.product.type,
            title: item.product.title,
            sku: item.sku,
            variantTitle: item.variantTitle,
            slotStart: item.slotStart,
            slotEnd: item.slotEnd,
            quantity: item.quantity,
            unitPricePaise: item.unitPricePaise,
            grossPaise: item.pricing.grossPaise,
            discountPaise: item.pricing.discountPaise,
            netPaise: item.pricing.netPaise,
            taxRateBps: item.taxRateBps,
            taxablePaise: item.pricing.taxablePaise,
            taxPaise: item.pricing.taxPaise,
            commissionBps: item.commissionBps,
            commissionPaise: item.pricing.commissionPaise,
            shippingPaise: item.shippingPaise,
          })),
          coupon: order.coupon
            ? { code: order.coupon.code, discountPaise: order.totals.discountPaise }
            : null,
          shippingAddress: order.items.some((i) => i.product.type === "PHYSICAL")
            ? shippingAddress
            : null,
          totals: order.totals,
        });
      }

      const orders = await Order.create(orderDocs, { session, ordered: true });
      const [checkout] = await Checkout.create(
        [
          {
            _id: checkoutId,
            userId: user.id,
            status: "PENDING_PAYMENT",
            currency: quote.currency,
            couponCodes: quote.orders.flatMap((o) => (o.coupon ? [o.coupon.code] : [])),
            shippingAddress,
            totals: quote.totals,
            orderIds: orders.map((o) => o._id),
            expiresAt,
          },
        ],
        { session },
      );
      if (!checkout) throw new Error("checkout was not created");

      await OutboxEvent.create(
        [
          {
            type: "checkout.created",
            aggregateType: "Checkout",
            aggregateId: checkoutId.toString(),
            payload: {
              userId: user.id,
              orderIds: orders.map((o) => o._id.toString()),
              totalPaise: quote.totals.totalPaise,
              currency: quote.currency,
            },
          },
        ],
        { session },
      );
      return { checkout, orders };
    });
  } catch (error) {
    // two checkouts for the same user at the same moment: the database let one win
    if (isDuplicateKeyError(error)) {
      throw conflict("Another checkout was started at the same time, please try again");
    }
    throw error;
  }

  // outside the transaction: the queue is another system. if it fails, the
  // periodic sweep still expires the checkout, so we only log it.
  const { checkout, orders } = result;
  try {
    await deps.scheduleExpiry(checkout._id.toString(), checkout.expiresAt);
  } catch (error) {
    deps.logger.warn(
      { err: error, checkoutId: checkout._id.toString() },
      "Could not schedule checkout expiry, the sweep will handle it",
    );
  }
  return toCheckoutResponse(checkout, orders);
};

// ---------- expire / cancel ----------

// releases one checkout if it is still open and its time is up. returns true
// if this call expired it (false if it was already closed or not due yet).
export const expireCheckout = async (checkoutId: string, now = new Date()) => {
  const closed = await runInTransaction((session) =>
    releaseCheckout(
      { _id: checkoutId, expiresAt: mongoose.trusted({ $lte: now }) },
      "EXPIRED",
      now,
      session,
    ),
  );
  return closed !== null;
};

// backup for lost or delayed queue jobs: expires every open checkout that is due.
// the worker passes payment.service's expire, which asks the provider first.
export const sweepExpiredCheckouts = async (
  now = new Date(),
  batchSize = 100,
  expire: (checkoutId: string, now: Date) => Promise<boolean> = expireCheckout,
) => {
  const due = await Checkout.find({
    status: "PENDING_PAYMENT",
    expiresAt: mongoose.trusted({ $lte: now }),
  })
    .sort({ expiresAt: 1 })
    .limit(batchSize);
  let expired = 0;
  for (const checkout of due) {
    if (await expire(checkout._id.toString(), now)) expired += 1;
  }
  return expired;
};

export const cancelCheckout = async (user: AuthUser, checkoutId: string) => {
  const existing = await Checkout.findOne({ _id: checkoutId, userId: user.id });
  if (!existing) throw notFound("Checkout not found");

  const closed = await runInTransaction((session) =>
    releaseCheckout({ _id: checkoutId, userId: user.id }, "CANCELLED", new Date(), session),
  );
  if (!closed) {
    if (existing.status === "PENDING_PAYMENT") {
      throw conflict("Your payment for this checkout is being confirmed, it cannot be cancelled");
    }
    throw conflict(`This checkout is already ${existing.status.toLowerCase()}`);
  }
  return toCheckoutResponse(closed, await Order.find({ checkoutId }).sort({ _id: 1 }));
};

// ---------- reading ----------

const loadCheckout = async (filter: Record<string, unknown>) => {
  let checkout = await Checkout.findOne(filter);
  // the job may not have run yet: never show a checkout as open after its time.
  // once a payment was started only the worker expires it, because it asks the
  // provider first (the customer may have paid a moment ago).
  if (
    checkout?.status === "PENDING_PAYMENT" &&
    !checkout.paymentStartedAt &&
    checkout.expiresAt <= new Date()
  ) {
    await expireCheckout(checkout._id.toString());
    checkout = await Checkout.findById(checkout._id);
  }
  return checkout;
};

export const getCheckout = async (user: AuthUser, checkoutId: string) => {
  const checkout = await loadCheckout({ _id: checkoutId, userId: user.id });
  if (!checkout) throw notFound("Checkout not found");
  return toCheckoutResponse(checkout, await Order.find({ checkoutId }).sort({ _id: 1 }));
};

// the open checkout, or null
export const getCurrentCheckout = async (user: AuthUser) => {
  const checkout = await loadCheckout({ userId: user.id, status: "PENDING_PAYMENT" });
  if (checkout?.status !== "PENDING_PAYMENT") return null;
  return toCheckoutResponse(
    checkout,
    await Order.find({ checkoutId: checkout._id }).sort({ _id: 1 }),
  );
};
