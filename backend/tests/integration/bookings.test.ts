import type { Express } from "express";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { BookingSlot } from "../../src/models/booking-slot.model.js";
import { Booking } from "../../src/models/booking.model.js";
import { Order } from "../../src/models/order.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { Refund } from "../../src/models/refund.model.js";
import { autoCompleteBookings } from "../../src/services/booking.service.js";
import { buildPaymentDeps } from "../../src/services/payment-provider.service.js";
import { syncRefunds } from "../../src/services/refund.service.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  createUserAndLogin,
  dropTestDb,
} from "../helpers/auth.js";
import { createProductViaApi, serviceProduct } from "../helpers/marketplace.js";
import { buyAndPay, createShop } from "../helpers/paid-order.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface BookingBody {
  id: string;
  status: string;
  slotStart: string;
  refundId: string | null;
  rescheduleCount: number;
  history: { by: string }[];
}

describe("bookings (integration, fake razorpay)", () => {
  const fake = createFakeProvider();
  const { files } = buildAuthTestApp();
  const config = testConfig({ AUTH_RATE_LIMIT_MAX: "10000", RATE_LIMIT_MAX: "10000" });
  const app: Express = createApp({
    config,
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    paymentProviders: [fake.provider],
  });
  const deps = buildPaymentDeps(config, silentLogger, [fake.provider]);

  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;
  beforeAll(async () => {
    await connectTestDb();
    admin = await createUserAndLogin(app, "ADMIN");
  });
  afterAll(dropTestDb);
  beforeEach(() => {
    fake.behaviour.refund = "ok";
    fake.behaviour.refundStatus = "PROCESSED";
  });

  // a shop selling a one-person service, and its slots from 3 days out
  const serviceShop = async () => {
    const shop = await createShop(app, `Repairs ${randomUUID().slice(0, 6)}`);
    const product = await createProductViaApi(
      app,
      shop.seller.accessToken,
      serviceProduct(shop.storeId),
    );
    const res = await request(app)
      .get(`/api/v1/products/${product.id}/slots`)
      .query({ from: new Date(Date.now() + 3 * DAY).toISOString() })
      .expect(200);
    const slots = (res.body.data.slots as { start: string }[]).map((s) => s.start);
    return { shop, productId: product.id, slots };
  };

  const book = async (productId: string, ...slotStarts: string[]) => {
    const paid = await buyAndPay(
      app,
      fake,
      slotStarts.map((slotStart) => ({ productId, slotStart })),
    );
    const bookings = await Booking.find({ orderId: paid.orderId }).sort({ slotStart: 1 }).lean();
    return { ...paid, bookingIds: bookings.map((b) => b._id.toString()) };
  };

  const booked = async (productId: string, slotStart: string) =>
    (await BookingSlot.findOne({ productId, slotStart: new Date(slotStart) }).lean())?.booked ?? 0;

  // moves a booking in time (the app never lets anyone do this)
  const moveTo = (id: string, start: Date) =>
    Booking.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(id) },
      { $set: { slotStart: start, slotEnd: new Date(start.getTime() + HOUR) } },
    );

  const post = (path: string, token: string, body: object = {}) =>
    request(app).post(`/api/v1/bookings${path}`).set(bearer(token)).send(body);

  // ---------- cancel ----------

  it("lets a customer cancel well before the start: place freed and the line refunded", async () => {
    const { productId, slots } = await serviceShop();
    const slot = slots[0] ?? "";
    const { user, orderId, bookingIds } = await book(productId, slot);
    const id = bookingIds[0] ?? "";
    expect(await booked(productId, slot)).toBe(1);

    const res = await post(`/mine/${id}/cancel`, user.accessToken, {
      reason: "Plans changed",
    }).expect(200);
    const body = res.body.data as BookingBody;
    expect(body).toMatchObject({ status: "CANCELLED", cancelledBy: "CUSTOMER" });
    expect(await booked(productId, slot)).toBe(0);

    const refund = await Refund.findById(body.refundId).lean();
    expect(refund).toMatchObject({
      reason: "BOOKING_CANCELLED",
      status: "SUCCEEDED",
      amountPaise: 150_000,
    });
    expect((await Order.findById(orderId).lean())?.status).toBe("REFUNDED");
    expect(await OutboxEvent.countDocuments({ type: "booking.cancelled", aggregateId: id })).toBe(
      1,
    );
    expect(await AuditLog.countDocuments({ action: "booking.cancelled", targetId: id })).toBe(1);

    // a second click changes nothing
    await post(`/mine/${id}/cancel`, user.accessToken).expect(409);
    expect(await Refund.countDocuments({ orderId })).toBe(1);
    // the freed place can be bought again
    await book(productId, slot);
  });

  it("refuses a customer inside the cutoff, but lets the seller cancel then", async () => {
    const { shop, productId, slots } = await serviceShop();
    const { user, bookingIds } = await book(productId, slots[0] ?? "");
    const id = bookingIds[0] ?? "";
    await moveTo(id, new Date(Date.now() + 2 * HOUR));

    const late = await post(`/mine/${id}/cancel`, user.accessToken).expect(409);
    expect(late.body.error.message).toMatch(/up to 24 hours before the start/);

    // another seller cannot see it; the customer cannot use the seller route
    const other = await createShop(app, `Other ${randomUUID().slice(0, 6)}`);
    await post(`/selling/${id}/cancel`, other.seller.accessToken).expect(404);
    await post(`/selling/${id}/cancel`, user.accessToken).expect(403);

    const res = await post(`/selling/${id}/cancel`, shop.seller.accessToken, {
      reason: "Technician is ill",
    }).expect(200);
    expect(res.body.data).toMatchObject({ status: "CANCELLED", cancelledBy: "SELLER" });
    expect((await Refund.findById(res.body.data.refundId).lean())?.status).toBe("SUCCEEDED");
  });

  it("refunds only the cancelled line of a bigger order", async () => {
    const { productId, slots } = await serviceShop();
    const { user, orderId, bookingIds } = await book(productId, slots[0] ?? "", slots[1] ?? "");
    expect(bookingIds).toHaveLength(2);
    await post(`/mine/${bookingIds[0] ?? ""}/cancel`, user.accessToken).expect(200);

    const order = await Order.findById(orderId).lean();
    expect(order).toMatchObject({ status: "PARTIALLY_REFUNDED", refundedPaise: 150_000 });
    expect((await Booking.findById(bookingIds[1]).lean())?.status).toBe("CONFIRMED");
  });

  it("keeps the cancellation when the provider does not answer, and the refund job finishes it", async () => {
    const { productId, slots } = await serviceShop();
    const { user, bookingIds } = await book(productId, slots[0] ?? "");
    fake.behaviour.refund = "timeout";
    const res = await post(`/mine/${bookingIds[0] ?? ""}/cancel`, user.accessToken).expect(200);
    expect(res.body.data.status).toBe("CANCELLED");
    const refundId = res.body.data.refundId as string;
    expect((await Refund.findById(refundId).lean())?.status).toBe("PROCESSING");

    fake.behaviour.refund = "ok";
    await syncRefunds(deps, new Date(Date.now() + 10 * 60_000));
    expect((await Refund.findById(refundId).lean())?.status).toBe("SUCCEEDED");
  });

  // ---------- reschedule ----------

  it("moves a booking to a free slot, never into a full one, within the limit", async () => {
    const { shop, productId, slots } = await serviceShop();
    const [a, b, c, d] = slots;
    const { user, bookingIds } = await book(productId, a ?? "");
    const id = bookingIds[0] ?? "";
    // someone else holds slot c (capacity 1)
    await book(productId, c ?? "");

    const moved = await post(`/mine/${id}/reschedule`, user.accessToken, { slotStart: b }).expect(
      200,
    );
    expect(moved.body.data).toMatchObject({ slotStart: b, rescheduleCount: 1 });
    expect(await booked(productId, a ?? "")).toBe(0);
    expect(await booked(productId, b ?? "")).toBe(1);

    const full = await post(`/mine/${id}/reschedule`, user.accessToken, { slotStart: c }).expect(
      409,
    );
    expect(full.body.error.message).toBe("This time slot is fully booked");
    // nothing changed: the place in b is kept, c is not overbooked
    expect(await booked(productId, b ?? "")).toBe(1);
    expect(await booked(productId, c ?? "")).toBe(1);

    await post(`/mine/${id}/reschedule`, user.accessToken, { slotStart: b }).expect(409);
    const offGrid = new Date(new Date(b ?? "").getTime() + 7 * 60_000).toISOString();
    await post(`/mine/${id}/reschedule`, user.accessToken, { slotStart: offGrid }).expect(409);

    // the seller can move it too, without using the customer's moves
    const bySeller = await post(`/selling/${id}/reschedule`, shop.seller.accessToken, {
      slotStart: d,
    }).expect(200);
    expect(bySeller.body.data.rescheduleCount).toBe(1);
    await post(`/mine/${id}/reschedule`, user.accessToken, { slotStart: a }).expect(200);
    const limit = await post(`/mine/${id}/reschedule`, user.accessToken, { slotStart: b }).expect(
      409,
    );
    expect(limit.body.error.message).toMatch(/at most 2 times/);

    const history = (await post(`/mine/${id}/cancel`, user.accessToken).expect(200)).body.data
      .history as { by: string }[];
    expect(history.map((h) => h.by)).toEqual(["CUSTOMER", "SELLER", "CUSTOMER"]);
    // cancelling after moves refunds the line and frees the current slot
    expect(await booked(productId, a ?? "")).toBe(0);
  });

  // ---------- complete / no-show ----------

  it("completes and marks no-shows only once the time has come, and completes the rest later", async () => {
    const { shop, productId, slots } = await serviceShop();
    const { bookingIds } = await book(productId, slots[0] ?? "", slots[1] ?? "", slots[2] ?? "");
    const [first, second, third] = bookingIds;
    const seller = shop.seller.accessToken;

    await post(`/selling/${first ?? ""}/complete`, seller).expect(409);
    await moveTo(first ?? "", new Date(Date.now() - 10 * 60_000));
    const done = await post(`/selling/${first ?? ""}/complete`, seller).expect(200);
    expect(done.body.data).toMatchObject({ status: "COMPLETED", completedBy: "SELLER" });
    // a finished booking can no longer be cancelled
    await post(`/selling/${first ?? ""}/cancel`, seller).expect(409);

    // started but not ended: too early for a no-show
    await moveTo(second ?? "", new Date(Date.now() - 10 * 60_000));
    await post(`/selling/${second ?? ""}/no-show`, seller).expect(409);
    await moveTo(second ?? "", new Date(Date.now() - 2 * HOUR));
    expect(
      (await post(`/selling/${second ?? ""}/no-show`, seller).expect(200)).body.data.status,
    ).toBe("NO_SHOW");

    // nobody marked the third, which ended three days ago
    await moveTo(third ?? "", new Date(Date.now() - 3 * DAY));
    expect((await autoCompleteBookings(deps)).completed).toBeGreaterThanOrEqual(1);
    expect(await Booking.findById(third).lean()).toMatchObject({
      status: "COMPLETED",
      completedBy: "SYSTEM",
    });
  });

  // ---------- lists and admin ----------

  it("lists bookings for the customer, the seller and admins, each seeing only theirs", async () => {
    const { shop, productId, slots } = await serviceShop();
    const { user, bookingIds } = await book(productId, slots[0] ?? "");
    const id = bookingIds[0] ?? "";

    const mine = await request(app)
      .get("/api/v1/bookings/mine?when=upcoming")
      .set(bearer(user.accessToken))
      .expect(200);
    expect(mine.body.data.map((b: BookingBody) => b.id)).toEqual([id]);
    expect(mine.body.data[0].productTitle).toBe("Laptop Repair Consultation");

    const selling = await request(app)
      .get("/api/v1/bookings/selling")
      .set(bearer(shop.seller.accessToken))
      .expect(200);
    expect(selling.body.data.map((b: BookingBody) => b.id)).toEqual([id]);
    const stranger = await createUserAndLogin(app, "CUSTOMER");
    await request(app)
      .get(`/api/v1/bookings/mine/${id}`)
      .set(bearer(stranger.accessToken))
      .expect(404);
    await request(app).get("/api/v1/bookings").set(bearer(shop.seller.accessToken)).expect(403);

    const all = await request(app)
      .get(`/api/v1/bookings?sellerId=${shop.seller.sellerId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(all.body.data.map((b: BookingBody) => b.id)).toEqual([id]);
    const cancelled = await post(`/${id}/cancel`, admin.accessToken, {
      reason: "Fraud check",
    }).expect(200);
    expect(cancelled.body.data.cancelledBy).toBe("ADMIN");
  });
});
