import type { Express } from "express";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { Notification } from "../../src/models/notification.model.js";
import { Order } from "../../src/models/order.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { Seller } from "../../src/models/seller.model.js";
import type { EmailMessage } from "../../src/services/email.service.js";
import { deliverEmails, dispatchNotifications } from "../../src/services/notification.service.js";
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

const DAY = 86_400_000;

interface Item {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
}

describe("notifications (integration)", () => {
  const fake = createFakeProvider();
  const { files } = buildAuthTestApp();
  const app: Express = createApp({
    config: testConfig({ AUTH_RATE_LIMIT_MAX: "10000", RATE_LIMIT_MAX: "10000" }),
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    paymentProviders: [fake.provider],
  });

  // the outbox: what the email sender was asked to send
  const outbox: EmailMessage[] = [];
  let smtpDown = false;
  const sendEmail = (message: EmailMessage) => {
    if (smtpDown) return Promise.reject(new Error("smtp down"));
    outbox.push(message);
    return Promise.resolve();
  };
  const FRONTEND = "https://payflow.example.com";
  const deliver = (now = new Date()) => deliverEmails(sendEmail, FRONTEND, silentLogger, now);
  const dispatch = (now = new Date()) => dispatchNotifications(silentLogger, now);

  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;
  beforeAll(async () => {
    await connectTestDb();
    admin = await createUserAndLogin(app, "ADMIN");
  });
  afterAll(dropTestDb);
  beforeEach(() => {
    outbox.length = 0;
    smtpDown = false;
  });

  const mine = async (token: string, query = "") => {
    const res = await request(app)
      .get(`/api/v1/notifications/mine${query}`)
      .set(bearer(token))
      .expect(200);
    return res.body as { data: Item[]; meta: { unread: number } };
  };

  const paidOrder = async () => {
    const shop = await createShop(app, `Shop ${randomUUID().slice(0, 6)}`);
    const lamp = await shop.lamp();
    const paid = await buyAndPay(app, fake, [{ productId: lamp.id, sku: lamp.sku }]);
    return { shop, ...paid };
  };

  it("tells the buyer and the seller about a paid order, once, in the app and by email", async () => {
    const { shop, user, orderId } = await paidOrder();
    const order = await Order.findById(orderId).lean();
    await dispatch();
    await dispatch();

    const customer = await mine(user.accessToken);
    expect(customer.data.map((n: Item) => n.type)).toEqual(["ORDER_PAID"]);
    expect(customer.data[0]?.body).toBe(
      `We received ₹200.00 for order ${order?.orderNumber ?? ""}. Thank you!`,
    );
    expect(customer.meta.unread).toBe(1);
    const seller = await mine(shop.seller.accessToken);
    expect(seller.data.map((n: Item) => [n.type, n.link])).toEqual([
      ["NEW_ORDER", `/seller/orders/${orderId}`],
    ]);

    const sent = await deliver();
    expect(sent.sent).toBeGreaterThanOrEqual(2);
    const toCustomer = outbox.find((m) => m.to === user.email);
    expect(toCustomer?.subject).toBe("Payment received");
    expect(toCustomer?.text).toContain(`${FRONTEND}/account/orders`);
    expect(toCustomer?.text).toContain("notification settings");
    // nothing is sent twice
    outbox.length = 0;
    await deliver();
    expect(outbox.filter((m) => m.to === user.email)).toEqual([]);
  });

  it("keeps in-app notifications but sends no email when the user turned emails off", async () => {
    const buyer = await createUserAndLogin(app, "CUSTOMER");
    const prefs = () =>
      request(app).get("/api/v1/notifications/preferences").set(bearer(buyer.accessToken));
    expect((await prefs().expect(200)).body.data).toEqual({ notifyByEmail: true });
    await request(app)
      .put("/api/v1/notifications/preferences")
      .set(bearer(buyer.accessToken))
      .send({ notifyByEmail: "no" })
      .expect(400);
    await request(app)
      .put("/api/v1/notifications/preferences")
      .set(bearer(buyer.accessToken))
      .send({ notifyByEmail: false })
      .expect(200);
    expect((await prefs().expect(200)).body.data).toEqual({ notifyByEmail: false });

    // a refund request from this buyer's shop order goes to the seller; the
    // buyer's own refund approval is in-app only
    const shop = await createShop(app, `Shop ${randomUUID().slice(0, 6)}`);
    const lamp = await shop.lamp();
    const paid = await buyAndPay(app, fake, [{ productId: lamp.id, sku: lamp.sku }]);
    await request(app)
      .post("/api/v1/refunds/issue")
      .set(bearer(admin.accessToken))
      .set("Idempotency-Key", randomUUID())
      .send({ orderId: paid.orderId, reason: "CHANGED_MIND" })
      .expect(201);
    await dispatch();
    // the payment of `paid` belongs to its own (new) customer; check them
    const types = (await mine(paid.user.accessToken)).data.map((n: Item) => n.type);
    expect(types).toEqual(
      expect.arrayContaining(["ORDER_PAID", "REFUND_APPROVED", "REFUND_SUCCEEDED"]),
    );

    // now the buyer with emails off: switch that customer off and dispatch again
    await request(app)
      .put("/api/v1/notifications/preferences")
      .set(bearer(paid.user.accessToken))
      .send({ notifyByEmail: false })
      .expect(200);
    await deliver();
    expect(outbox.filter((m) => m.to === paid.user.email)).toEqual([]);
    const statuses = await Notification.find({ userId: paid.user.userId }).lean();
    expect(statuses.every((n) => n.email.status === "SKIPPED")).toBe(true);
  });

  it("marks notifications read, one or all, and only the user's own", async () => {
    const { user } = await paidOrder();
    await dispatch();
    const [first] = (await mine(user.accessToken)).data;
    const other = await createUserAndLogin(app, "CUSTOMER");
    await request(app)
      .post(`/api/v1/notifications/mine/${first?.id ?? ""}/read`)
      .set(bearer(other.accessToken))
      .expect(404);

    const read = await request(app)
      .post(`/api/v1/notifications/mine/${first?.id ?? ""}/read`)
      .set(bearer(user.accessToken))
      .expect(200);
    expect(read.body.data.readAt).not.toBeNull();
    // reading again keeps the first time
    const again = await request(app)
      .post(`/api/v1/notifications/mine/${first?.id ?? ""}/read`)
      .set(bearer(user.accessToken))
      .expect(200);
    expect(again.body.data.readAt).toBe(read.body.data.readAt);

    const count = await request(app)
      .get("/api/v1/notifications/mine/unread-count")
      .set(bearer(user.accessToken))
      .expect(200);
    expect(count.body.data.unread).toBe(0);
    expect((await mine(user.accessToken, "?unread=true")).data).toEqual([]);
    await request(app)
      .post("/api/v1/notifications/mine/read-all")
      .set(bearer(user.accessToken))
      .expect(200);
    await request(app).get("/api/v1/notifications/mine").expect(401);
  });

  it("retries a failing email with growing waits and gives up after five tries", async () => {
    const { user } = await paidOrder();
    await dispatch();
    smtpDown = true;
    let now = new Date();
    for (let i = 0; i < 5; i += 1) {
      await deliver(now);
      // well past any wait
      now = new Date(now.getTime() + 60 * 60_000);
    }
    const n = await Notification.findOne({ userId: user.userId, type: "ORDER_PAID" }).lean();
    expect(n?.email).toMatchObject({ status: "FAILED", attempts: 5, lastError: "smtp down" });
    // the in-app notification is still there
    expect((await mine(user.accessToken)).data).toHaveLength(1);
  });

  it("tells the other side about a booking cancelled or moved", async () => {
    const shop = await createShop(app, `Repairs ${randomUUID().slice(0, 6)}`);
    const product = await createProductViaApi(
      app,
      shop.seller.accessToken,
      serviceProduct(shop.storeId),
    );
    const slots = (
      await request(app)
        .get(`/api/v1/products/${product.id}/slots`)
        .query({ from: new Date(Date.now() + 3 * DAY).toISOString() })
    ).body.data.slots as { start: string }[];
    const paid = await buyAndPay(app, fake, [
      { productId: product.id, slotStart: slots[0]?.start },
      { productId: product.id, slotStart: slots[1]?.start },
    ]);
    const [moveMe, cancelMe] = (
      await request(app).get("/api/v1/bookings/mine").set(bearer(paid.user.accessToken))
    ).body.data as { id: string; slotStart: string }[];
    await dispatch();

    await request(app)
      .post(`/api/v1/bookings/mine/${moveMe?.id ?? ""}/reschedule`)
      .set(bearer(paid.user.accessToken))
      .send({ slotStart: slots[2]?.start })
      .expect(200);
    await request(app)
      .post(`/api/v1/bookings/selling/${cancelMe?.id ?? ""}/cancel`)
      .set(bearer(shop.seller.accessToken))
      .send({ reason: "Technician is ill" })
      .expect(200);
    await dispatch();

    const seller = (await mine(shop.seller.accessToken)).data;
    const moved = seller.find((n) => n.type === "BOOKING_RESCHEDULED");
    expect(moved?.body).toMatch(
      /^Laptop Repair Consultation was moved by the customer from .+ to .+\.$/,
    );
    // the seller cancelled: the seller is not told about it, the customer is
    expect(seller.some((n) => n.type === "BOOKING_CANCELLED")).toBe(false);

    const customer = (await mine(paid.user.accessToken)).data;
    const cancelled = customer.find((n) => n.type === "BOOKING_CANCELLED");
    expect(cancelled?.body).toMatch(
      /cancelled by the store\. Reason: Technician is ill ₹1,500\.00 is being refunded\.$/,
    );
    // the booking refund: "sent" is told, "approved" is not repeated
    expect(customer.map((n) => n.type)).toContain("REFUND_SUCCEEDED");
    expect(customer.map((n) => n.type)).not.toContain("REFUND_APPROVED");
  });

  it("tells applicants and sellers about decisions and payouts", async () => {
    const applicant = await createUserAndLogin(app, "CUSTOMER");
    const applied = await request(app)
      .post("/api/v1/sellers/apply")
      .set(bearer(applicant.accessToken))
      .send({
        businessName: "Asha Crafts",
        businessType: "INDIVIDUAL",
        phone: "+919876543210",
        country: "IN",
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/sellers/${applied.body.data.id as string}/approve`)
      .set(bearer(admin.accessToken))
      .expect(200);

    // a payout event as the settlement engine writes it
    const seller = await Seller.findOne({ userId: applicant.userId }).lean();
    await OutboxEvent.create({
      type: "payout.processed",
      aggregateType: "Transfer",
      aggregateId: new mongoose.Types.ObjectId().toString(),
      payload: { sellerId: seller?._id.toString(), amountPaise: 123_456, currency: "INR" },
    });
    await dispatch();
    const items = (await mine(applicant.accessToken)).data;
    expect(items.map((n) => [n.type, n.body])).toEqual([
      ["PAYOUT_PROCESSED", "₹1,234.56 was paid out to your account."],
      [
        "SELLER_APPROVED",
        "Your seller application was approved. Create your store and add products.",
      ],
    ]);
  });

  it("ignores events older than three days (a new install does not mail about the past)", async () => {
    const user = await createUserAndLogin(app, "CUSTOMER");
    const old = await OutboxEvent.create({
      type: "seller.rejected",
      aggregateType: "Seller",
      aggregateId: new mongoose.Types.ObjectId().toString(),
      payload: { userId: user.userId, reason: "Incomplete" },
    });
    await OutboxEvent.collection.updateOne(
      { _id: old._id },
      { $set: { createdAt: new Date(Date.now() - 4 * DAY) } },
    );
    await dispatch();
    expect((await mine(user.accessToken)).data).toEqual([]);
  });
});
