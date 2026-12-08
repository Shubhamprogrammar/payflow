import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import {
  BOOKING_LIMITS,
  BOOKING_STATUSES,
  type BookingActor,
  type BookingStatus,
} from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import { BookingSlot } from "../models/booking-slot.model.js";
import { Booking, type BookingDocument } from "../models/booking.model.js";
import { Order } from "../models/order.model.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { Product } from "../models/product.model.js";
import { Seller } from "../models/seller.model.js";
import { isBookableSlot } from "../utils/availability.js";
import { cancellationRefund, whyNot, type BookingAction } from "../utils/booking.js";
import { conflict, isDuplicateKeyError, notFound } from "../utils/errors.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import type { PaymentDeps } from "./payment-provider.service.js";
import { availabilityFor } from "./product.service.js";
import { createBookingRefund, refundableLeft, submitRefund } from "./refund.service.js";

// what happens to a paid booking: the customer cancels (refunded) or moves it,
// the seller cancels, moves, completes it or marks a no-show, and a job
// completes what nobody marked. every change is one conditional update on the
// current status (and slot), so two people can never both change one booking.
// a cancellation gives the place back and refunds the line in the same
// transaction; the refund is sent to the provider after the commit.

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

// what a list shows by default: bookings that were paid for
const PAID_STATUSES: BookingStatus[] = ["CONFIRMED", "CANCELLED", "COMPLETED", "NO_SHOW"];

// ---------- input ----------

export const bookingParamsSchema = z.object({ id: objectIdSchema });

// the body is optional: a cancel without a reason is fine
export const cancelBookingSchema = z
  .object({
    reason: z.string().trim().min(3).max(BOOKING_LIMITS.REASON_MAX_LENGTH).optional(),
  })
  .default({});

export const rescheduleBookingSchema = z.object({ slotStart: z.iso.datetime() });

export const myBookingsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(BOOKING_STATUSES).optional(),
  // upcoming: not started yet, soonest first; past: newest first
  when: z.enum(["upcoming", "past"]).optional(),
});

export const sellingBookingsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(BOOKING_STATUSES).optional(),
  productId: objectIdSchema.optional(),
  // slots starting in [from, to)
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

// ---------- responses ----------

const toBooking = (b: BookingDocument, titles: Map<string, string>) => ({
  id: b._id.toString(),
  orderId: b.orderId.toString(),
  productId: b.productId.toString(),
  productTitle: titles.get(b.productId.toString()) ?? null,
  storeId: b.storeId.toString(),
  sellerId: b.sellerId.toString(),
  customerId: b.customerId.toString(),
  slotStart: b.slotStart.toISOString(),
  slotEnd: b.slotEnd.toISOString(),
  status: b.status,
  rescheduleCount: b.rescheduleCount,
  history: b.history.map((h) => ({
    fromStart: h.fromStart.toISOString(),
    toStart: h.toStart.toISOString(),
    by: h.by,
    at: h.at.toISOString(),
  })),
  confirmedAt: iso(b.confirmedAt),
  cancelledAt: iso(b.cancelledAt),
  cancelledBy: b.cancelledBy ?? null,
  cancelReason: b.cancelReason ?? null,
  refundId: b.refundId?.toString() ?? null,
  completedAt: iso(b.completedAt),
  completedBy: b.completedBy ?? null,
  noShowAt: iso(b.noShowAt),
  createdAt: b.createdAt.toISOString(),
});

const withTitles = async (bookings: BookingDocument[]) => {
  const ids = [...new Set(bookings.map((b) => b.productId.toString()))];
  const products = await Product.find({ _id: mongoose.trusted({ $in: ids }) }, { title: 1 }).lean();
  const titles = new Map(products.map((p) => [p._id.toString(), p.title]));
  return bookings.map((b) => toBooking(b, titles));
};

const one = async (booking: BookingDocument) => (await withTitles([booking]))[0];

// ---------- finding a booking the caller may touch ----------

type Role = "customer" | "seller" | "admin";

const actorOf = (role: Role): BookingActor =>
  role === "customer" ? "CUSTOMER" : role === "seller" ? "SELLER" : "ADMIN";

const mySellerId = async (user: AuthUser) => (await Seller.findOne({ userId: user.id }))?._id;

// 404 rather than 403 for someone else's booking: its existence is not shown
const loadBooking = async (user: AuthUser, id: string, role: Role) => {
  const filter: Record<string, unknown> = { _id: id };
  if (role === "customer") filter.customerId = user.id;
  if (role === "seller") {
    const sellerId = await mySellerId(user);
    if (!sellerId) throw notFound("Booking not found");
    filter.sellerId = sellerId;
  }
  const booking = await Booking.findOne(filter);
  if (!booking) throw notFound("Booking not found");
  return booking;
};

const check = (
  action: BookingAction,
  role: Role,
  booking: BookingDocument,
  now: Date,
  deps: PaymentDeps,
) => {
  if (booking.status !== "CONFIRMED") {
    throw conflict(`This booking is ${booking.status.toLowerCase().replace("_", "-")}`);
  }
  const reason = whyNot(action, actorOf(role), booking, now, deps.config.bookings);
  if (reason) throw conflict(reason);
};

const event = (
  type: string,
  booking: BookingDocument,
  payload: Record<string, unknown>,
  session: ClientSession,
) =>
  OutboxEvent.create(
    [
      {
        type,
        aggregateType: "Booking",
        aggregateId: booking._id.toString(),
        payload: {
          orderId: booking.orderId.toString(),
          customerId: booking.customerId.toString(),
          sellerId: booking.sellerId.toString(),
          productId: booking.productId.toString(),
          slotStart: booking.slotStart.toISOString(),
          ...payload,
        },
      },
    ],
    { session },
  );

// one place back in the slot's counter
const freePlace = (booking: BookingDocument, session: ClientSession) =>
  BookingSlot.updateOne(
    {
      productId: booking.productId,
      slotStart: booking.slotStart,
      booked: mongoose.trusted({ $gte: 1 }),
    },
    { $inc: { booked: -1 } },
    { session },
  );

// ---------- cancel ----------

// the line this booking was bought on (older bookings have no orderItemId: they
// are matched on the product and the slot that was bought)
const lineOf = async (booking: BookingDocument, session: ClientSession) => {
  const order = await Order.findById(booking.orderId, null, { session });
  if (!order) throw new Error("the booking's order is missing");
  const boughtStart = (booking.history[0]?.fromStart ?? booking.slotStart).getTime();
  const line = order.items.find((item) =>
    booking.orderItemId
      ? item._id.equals(booking.orderItemId)
      : item.productId.equals(booking.productId) && item.slotStart?.getTime() === boughtStart,
  );
  return { order, line };
};

export const cancelBooking = async (
  user: AuthUser,
  id: string,
  role: Role,
  input: z.infer<typeof cancelBookingSchema>,
  meta: RequestMeta,
  deps: PaymentDeps,
) => {
  const booking = await loadBooking(user, id, role);
  const now = new Date();
  check("cancel", role, booking, now, deps);
  const by = actorOf(role);

  const result = await runInTransaction(async (session) => {
    const cancelled = await Booking.findOneAndUpdate(
      { _id: booking._id, status: "CONFIRMED", slotStart: booking.slotStart },
      {
        $set: {
          status: "CANCELLED",
          cancelledAt: now,
          cancelledBy: by,
          cancelReason: input.reason ?? null,
        },
      },
      { session, returnDocument: "after" },
    );
    if (!cancelled) throw conflict("This booking was changed meanwhile, please reload it");
    await freePlace(cancelled, session);

    // the money for the line goes back (a fully refunded order has none left)
    const { order, line } = await lineOf(cancelled, session);
    const amount =
      line && (order.status === "PAID" || order.status === "PARTIALLY_REFUNDED")
        ? cancellationRefund(line, refundableLeft(order))
        : 0;
    const refund =
      amount > 0
        ? await createBookingRefund(
            order,
            amount,
            user.id,
            input.reason ?? `Booking cancelled by the ${by.toLowerCase()}`,
            session,
          )
        : null;
    if (refund) {
      await Booking.updateOne(
        { _id: cancelled._id },
        { $set: { refundId: refund._id } },
        { session },
      );
    }
    await event(
      "booking.cancelled",
      cancelled,
      {
        by,
        reason: input.reason ?? null,
        refundId: refund?._id.toString() ?? null,
        refundPaise: refund?.amountPaise ?? 0,
        currency: order.currency,
      },
      session,
    );
    await recordAudit(
      {
        actorId: user.id,
        action: "booking.cancelled",
        targetType: "Booking",
        targetId: id,
        metadata: { by, refundPaise: refund?.amountPaise ?? 0, reason: input.reason ?? null },
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return { refundId: refund?._id.toString() ?? null };
  });

  // outside the transaction: the provider call. no answer is fine, the refund
  // job sends APPROVED refunds again
  if (result.refundId) {
    try {
      await submitRefund(result.refundId, deps);
    } catch (error) {
      deps.logger.warn({ err: error, refundId: result.refundId }, "Booking refund not sent yet");
    }
  }
  return one((await Booking.findById(booking._id)) ?? booking);
};

// ---------- reschedule ----------

export const rescheduleBooking = async (
  user: AuthUser,
  id: string,
  role: Role,
  input: z.infer<typeof rescheduleBookingSchema>,
  meta: RequestMeta,
  deps: PaymentDeps,
) => {
  const booking = await loadBooking(user, id, role);
  const now = new Date();
  check("reschedule", role, booking, now, deps);

  const product = await Product.findById(booking.productId);
  const availability = product ? availabilityFor(product) : null;
  if (!product || !availability) throw conflict("This service can no longer be booked");
  const toStart = new Date(input.slotStart);
  if (toStart.getTime() === booking.slotStart.getTime()) {
    throw conflict("The booking is already at this time");
  }
  if (!isBookableSlot(availability, toStart, now)) {
    throw conflict("This time slot is not available");
  }
  const toEnd = new Date(toStart.getTime() + availability.durationMinutes * 60_000);
  const by = actorOf(role);

  try {
    await runInTransaction(async (session) => {
      // take a place in the new slot first (never more than capacity)...
      const key = { productId: booking.productId, slotStart: toStart };
      await BookingSlot.updateOne(key, { $setOnInsert: { booked: 0 } }, { upsert: true, session });
      const taken = await BookingSlot.updateOne(
        { ...key, booked: mongoose.trusted({ $lt: availability.capacity }) },
        { $inc: { booked: 1 } },
        { session },
      );
      if (taken.modifiedCount !== 1) throw conflict("This time slot is fully booked");

      // ...then move the booking, only if nobody changed it meanwhile
      const moved = await Booking.findOneAndUpdate(
        { _id: booking._id, status: "CONFIRMED", slotStart: booking.slotStart },
        {
          $set: { slotStart: toStart, slotEnd: toEnd },
          $inc: { rescheduleCount: by === "CUSTOMER" ? 1 : 0 },
          $push: { history: { fromStart: booking.slotStart, toStart, by, at: now } },
        },
        { session, returnDocument: "after" },
      );
      if (!moved) throw conflict("This booking was changed meanwhile, please reload it");
      await freePlace(booking, session);
      await event(
        "booking.rescheduled",
        moved,
        { by, fromStart: booking.slotStart.toISOString(), toStart: toStart.toISOString() },
        session,
      );
      await recordAudit(
        {
          actorId: user.id,
          action: "booking.rescheduled",
          targetType: "Booking",
          targetId: id,
          metadata: { by, from: booking.slotStart.toISOString(), to: toStart.toISOString() },
          ip: meta.ip,
          requestId: meta.requestId,
        },
        session,
      );
    });
  } catch (error) {
    // the same checkout already has this product at that time (unique index)
    if (isDuplicateKeyError(error)) throw conflict("You already have this service at that time");
    throw error;
  }
  return one((await Booking.findById(booking._id)) ?? booking);
};

// ---------- complete / no-show ----------

const finish = async (
  user: AuthUser,
  id: string,
  role: Role,
  action: "complete" | "no-show",
  meta: RequestMeta,
  deps: PaymentDeps,
) => {
  const booking = await loadBooking(user, id, role);
  const now = new Date();
  check(action, role, booking, now, deps);
  const set =
    action === "complete"
      ? { status: "COMPLETED", completedAt: now, completedBy: actorOf(role) }
      : { status: "NO_SHOW", noShowAt: now };
  const done = await runInTransaction(async (session) => {
    const changed = await Booking.findOneAndUpdate(
      { _id: booking._id, status: "CONFIRMED" },
      { $set: set },
      { session, returnDocument: "after" },
    );
    if (!changed) throw conflict("This booking was changed meanwhile, please reload it");
    await event(
      action === "complete" ? "booking.completed" : "booking.no_show",
      changed,
      {},
      session,
    );
    await recordAudit(
      {
        actorId: user.id,
        action: action === "complete" ? "booking.completed" : "booking.no_show",
        targetType: "Booking",
        targetId: id,
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return changed;
  });
  return one(done);
};

export const completeBooking = (
  user: AuthUser,
  id: string,
  role: Role,
  meta: RequestMeta,
  deps: PaymentDeps,
) => finish(user, id, role, "complete", meta, deps);

export const markNoShow = (
  user: AuthUser,
  id: string,
  role: Role,
  meta: RequestMeta,
  deps: PaymentDeps,
) => finish(user, id, role, "no-show", meta, deps);

// the job: confirmed bookings nobody marked, long after they ended
export const autoCompleteBookings = async (deps: Pick<PaymentDeps, "config">, now = new Date()) => {
  const before = new Date(now.getTime() - deps.config.bookings.autoCompleteHours * 3_600_000);
  const result = await Booking.updateMany(
    { status: "CONFIRMED", slotEnd: mongoose.trusted({ $lte: before }) },
    { $set: { status: "COMPLETED", completedAt: now, completedBy: "SYSTEM" } },
  );
  return { completed: result.modifiedCount };
};

// ---------- lists ----------

const page = async (
  filter: Record<string, unknown>,
  query: { page: number; limit: number },
  sort: Record<string, 1 | -1>,
) => {
  const [rows, total] = await Promise.all([
    Booking.find(filter)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Booking.countDocuments(filter),
  ]);
  return { bookings: await withTitles(rows), total };
};

const statusFilter = (status: BookingStatus | undefined) =>
  status ? status : mongoose.trusted({ $in: PAID_STATUSES });

const slotRange = (from?: Date, to?: Date) =>
  from || to
    ? {
        slotStart: mongoose.trusted({
          ...(from ? { $gte: from } : {}),
          ...(to ? { $lt: to } : {}),
        }),
      }
    : {};

// GET /bookings/mine. the fixed filter goes last, so the query cannot widen it
export const listMyBookings = (user: AuthUser, query: z.infer<typeof myBookingsQuerySchema>) => {
  const now = new Date();
  const when =
    query.when === "upcoming"
      ? { slotStart: mongoose.trusted({ $gte: now }) }
      : query.when === "past"
        ? { slotStart: mongoose.trusted({ $lt: now }) }
        : {};
  return page(
    { status: statusFilter(query.status), ...when, customerId: user.id },
    query,
    query.when === "upcoming" ? { slotStart: 1, _id: 1 } : { slotStart: -1, _id: -1 },
  );
};

export const getMyBooking = async (user: AuthUser, id: string) =>
  one(await loadBooking(user, id, "customer"));

// GET /bookings/selling: the seller's calendar, soonest first
export const listSellingBookings = async (
  user: AuthUser,
  query: z.infer<typeof sellingBookingsQuerySchema>,
) => {
  const sellerId = await mySellerId(user);
  if (!sellerId) throw notFound("Seller profile not found");
  return page(
    {
      status: statusFilter(query.status),
      ...(query.productId ? { productId: query.productId } : {}),
      ...slotRange(query.from, query.to),
      sellerId,
    },
    query,
    { slotStart: 1, _id: 1 },
  );
};

export const getSellingBooking = async (user: AuthUser, id: string) =>
  one(await loadBooking(user, id, "seller"));

export const allBookingsQuerySchema = sellingBookingsQuerySchema.extend({
  sellerId: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
});

// GET /bookings (admin): every status, newest slot first
export const listAllBookings = (query: z.infer<typeof allBookingsQuerySchema>) =>
  page(
    {
      ...(query.status ? { status: query.status } : {}),
      ...(query.productId ? { productId: query.productId } : {}),
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...slotRange(query.from, query.to),
    },
    query,
    { slotStart: -1, _id: -1 },
  );

export const getAnyBooking = async (user: AuthUser, id: string) =>
  one(await loadBooking(user, id, "admin"));
