import type { Express } from "express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { Booking } from "../../src/models/booking.model.js";
import { Cart } from "../../src/models/cart.model.js";
import { Checkout } from "../../src/models/checkout.model.js";
import { Order } from "../../src/models/order.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { PaymentAttempt } from "../../src/models/payment-attempt.model.js";
import { Payment } from "../../src/models/payment.model.js";
import { Product } from "../../src/models/product.model.js";
import { buildPaymentDeps } from "../../src/services/payment-provider.service.js";
import { sweepDueCheckouts } from "../../src/services/payment.service.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  createUserAndLogin,
  dropTestDb,
} from "../helpers/auth.js";
import {
  createProductViaApi,
  createSellerAndLogin,
  createStoreViaApi,
  digitalProduct,
  physicalProduct,
  serviceProduct,
  uniqueSku,
} from "../helpers/marketplace.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
import { PDF_FILE } from "../helpers/storage.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

const ADDRESS = {
  name: "Asha Rao",
  phone: "+919876543210",
  line1: "12 Park Street",
  city: "Kolkata",
  state: "WB",
  postalCode: "700016",
  country: "IN",
};

// well past any checkout's 15 minutes
const later = () => new Date(Date.now() + 60 * 60_000);

describe("payments with razorpay (integration, fake provider)", () => {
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

  let seller: Awaited<ReturnType<typeof createSellerAndLogin>>;
  let storeId: string;
  let ebookId: string;
  let repairId: string;

  beforeAll(async () => {
    await connectTestDb();
    seller = await createSellerAndLogin(app);
    storeId = (await createStoreViaApi(app, seller.accessToken, "Asha Crafts")).id;
    repairId = (await createProductViaApi(app, seller.accessToken, serviceProduct(storeId))).id;
    const ebook = await createProductViaApi(
      app,
      seller.accessToken,
      digitalProduct(storeId, { taxRateBps: 1_800, downloadLimit: 2 }),
      false,
    );
    await request(app)
      .put(`/api/v1/products/${ebook.id}/file`)
      .set(bearer(seller.accessToken))
      .attach("file", PDF_FILE, "book.pdf");
    await request(app).post(`/api/v1/products/${ebook.id}/publish`).set(bearer(seller.accessToken));
    ebookId = ebook.id;
  });
  afterAll(dropTestDb);

  beforeEach(() => {
    fake.behaviour.createOrder = "ok";
    fake.behaviour.capture = "ok";
    fake.behaviour.reads = "ok";
  });

  // ---------- helpers ----------

  const lamp = async (stock = 5) => {
    const sku = uniqueSku("LAMP");
    const product = await createProductViaApi(
      app,
      seller.accessToken,
      physicalProduct(storeId, {
        variants: [{ sku, title: "Standard", pricePaise: 20_000, stock }],
      }),
    );
    return { id: product.id, sku };
  };
  const variant = async (productId: string, sku: string) => {
    const v = (await Product.findById(productId))?.physical?.variants.find((x) => x.sku === sku);
    return { onHand: v?.onHand, reserved: v?.reserved, available: v?.available };
  };

  // a customer with an open checkout for `quantity` lamps
  const openCheckout = async (quantity = 1) => {
    const user = await createUserAndLogin(app, "CUSTOMER");
    const item = await lamp();
    await request(app)
      .post("/api/v1/cart/items")
      .set(bearer(user.accessToken))
      .send({ productId: item.id, sku: item.sku, quantity })
      .expect(200);
    const res = await request(app)
      .post("/api/v1/checkout")
      .set(bearer(user.accessToken))
      .send({ shippingAddress: ADDRESS })
      .expect(201);
    return {
      user,
      item,
      checkoutId: res.body.data.id as string,
      total: res.body.data.totals.totalPaise as number,
    };
  };

  const start = (token: string, checkoutId: string) =>
    request(app)
      .post("/api/v1/payments")
      .set(bearer(token))
      .set("Idempotency-Key", randomUUID())
      .send({ checkoutId });

  const startOk = async (token: string, checkoutId: string) => {
    const res = await start(token, checkoutId).expect(200);
    return {
      paymentId: res.body.data.payment.id as string,
      orderId: res.body.data.providerCheckout.orderId as string,
    };
  };

  const verify = (token: string, paymentId: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/payments/mine/${paymentId}/verify`).set(bearer(token)).send(body);

  // ---------- starting ----------

  it("answers 503 when no provider is configured", async () => {
    const offline = createApp({
      config,
      logger: silentLogger,
      healthChecks: {},
      storage: files.storage,
      sendEmail: () => Promise.resolve(),
      paymentProviders: [],
    });
    const { user, checkoutId } = await openCheckout();
    const res = await request(offline)
      .post("/api/v1/payments")
      .set(bearer(user.accessToken))
      .set("Idempotency-Key", randomUUID())
      .send({ checkoutId });
    expect(res.status).toBe(503);
  });

  it("creates one payment and one provider order per checkout, even when asked many times", async () => {
    const { user, checkoutId, total } = await openCheckout(2);
    const before = fake.calls.createOrder;

    const results = await Promise.all([1, 2, 3].map(() => start(user.accessToken, checkoutId)));
    const ok = results.filter((r) => r.status === 200);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    // the others were told to retry in a moment
    for (const r of results.filter((x) => x.status !== 200)) expect(r.status).toBe(409);

    const again = await start(user.accessToken, checkoutId).expect(200);
    expect(fake.calls.createOrder - before).toBe(1);
    expect(again.body.data.providerCheckout).toMatchObject({
      provider: "RAZORPAY",
      key: "rzp_test_fakekey",
      amountPaise: total,
      currency: "INR",
    });
    const orderIds = [...ok, again].map((r) => r.body.data.providerCheckout.orderId as string);
    expect(new Set(orderIds).size).toBe(1);
    expect(again.body.data.providerCheckout.timeoutSeconds).toBeGreaterThan(800);
    expect(await Payment.countDocuments({ checkoutId })).toBe(1);

    const checkout = await request(app)
      .get(`/api/v1/checkout/${checkoutId}`)
      .set(bearer(user.accessToken));
    expect(checkout.body.data.paymentId).toBe(again.body.data.payment.id);
  });

  it("never lets another customer start, see or verify someone's payment", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    const stranger = await createUserAndLogin(app, "CUSTOMER");

    expect((await start(stranger.accessToken, checkoutId)).status).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/v1/payments/mine/${paymentId}`)
          .set(bearer(stranger.accessToken))
      ).status,
    ).toBe(404);
    expect((await verify(stranger.accessToken, paymentId, fake.pay(orderId))).status).toBe(404);
    expect((await request(app).get("/api/v1/payments").set(bearer(user.accessToken))).status).toBe(
      403,
    );
  });

  it("keeps the payment retryable when the provider order cannot be created", async () => {
    const { user, checkoutId } = await openCheckout();
    fake.behaviour.createOrder = "timeout";
    expect((await start(user.accessToken, checkoutId)).status).toBe(503);
    fake.behaviour.createOrder = "reject";
    expect((await start(user.accessToken, checkoutId)).status).toBe(503);
    expect((await Payment.findOne({ checkoutId }))?.status).toBe("FAILED");

    fake.behaviour.createOrder = "ok";
    const res = await start(user.accessToken, checkoutId).expect(200);
    expect(res.body.data.payment.status).toBe("PENDING");
  });

  // ---------- paying ----------

  it("captures a verified payment and fulfils everything exactly once", async () => {
    const user = await createUserAndLogin(app, "CUSTOMER");
    const item = await lamp(5);
    const slots = await request(app)
      .get(`/api/v1/products/${repairId}/slots`)
      .query({
        from: new Date(Date.now() + 2 * 86_400_000).toISOString(),
        to: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      });
    const slotStart = slots.body.data.slots[0].start as string;
    for (const body of [
      { productId: item.id, sku: item.sku, quantity: 2 },
      { productId: ebookId },
      { productId: repairId, slotStart },
    ]) {
      await request(app)
        .post("/api/v1/cart/items")
        .set(bearer(user.accessToken))
        .send(body)
        .expect(200);
    }
    const created = await request(app)
      .post("/api/v1/checkout")
      .set(bearer(user.accessToken))
      .send({ shippingAddress: ADDRESS })
      .expect(201);
    const checkoutId = created.body.data.id as string;
    expect(await variant(item.id, item.sku)).toEqual({ onHand: 5, reserved: 2, available: 3 });

    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    const reply = fake.pay(orderId);
    const captureCalls = fake.calls.capture;

    const res = await verify(user.accessToken, paymentId, reply).expect(200);
    expect(res.body.data).toMatchObject({ status: "CAPTURED", method: "card" });
    expect(fake.calls.capture - captureCalls).toBe(1);

    // the checkout and its orders are paid
    const checkout = await Checkout.findById(checkoutId);
    expect(checkout?.status).toBe("PAID");
    expect(checkout?.paidAt).toBeInstanceOf(Date);
    expect(checkout?.capturingProviderPaymentId).toBeNull();
    const orders = await Order.find({ checkoutId });
    expect(orders.every((o) => o.status === "PAID" && o.paidAt)).toBe(true);

    // stock left the shelf, the slot is the customer's, the cart is empty
    expect(await variant(item.id, item.sku)).toEqual({ onHand: 3, reserved: 0, available: 3 });
    expect((await Booking.findOne({ checkoutId }))?.status).toBe("CONFIRMED");
    expect((await Cart.findOne({ userId: user.userId }))?.items).toHaveLength(0);
    expect(
      await OutboxEvent.countDocuments({ type: "payment.captured", aggregateId: paymentId }),
    ).toBe(1);

    // verifying again (a double click, a refresh) changes nothing
    const again = await verify(user.accessToken, paymentId, reply).expect(200);
    expect(again.body.data.status).toBe("CAPTURED");
    expect(await variant(item.id, item.sku)).toEqual({ onHand: 3, reserved: 0, available: 3 });
    expect(
      await OutboxEvent.countDocuments({ type: "payment.captured", aggregateId: paymentId }),
    ).toBe(1);

    // a paid checkout cannot be paid, cancelled or replaced by mistake
    expect((await start(user.accessToken, checkoutId)).status).toBe(409);

    // the ebook can now be downloaded, up to the seller's limit of 2
    const order = await request(app).get("/api/v1/orders/mine").set(bearer(user.accessToken));
    const ebookOrder = (
      order.body.data as { id: string; paidAt: string; items: { id: string; type: string }[] }[]
    ).find((o) => o.items.some((i) => i.type === "DIGITAL"));
    expect(ebookOrder?.paidAt).toBeTruthy();
    const ebookItem = ebookOrder?.items.find((i) => i.type === "DIGITAL");
    const download = () =>
      request(app)
        .get(`/api/v1/orders/mine/${ebookOrder?.id ?? ""}/items/${ebookItem?.id ?? ""}/download`)
        .set(bearer(user.accessToken));
    const results = await Promise.all([download(), download(), download(), download()]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    const first = results.find((r) => r.status === 200);
    expect(first?.body.data.url).toContain("cloudinary.test/download");
    expect(first?.body.data.downloadLimit).toBe(2);
  });

  it("captures once when the browser sends the same success many times at once", async () => {
    const { user, item, checkoutId } = await openCheckout(2);
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    const reply = fake.pay(orderId);

    const results = await Promise.all(
      [1, 2, 3, 4].map(() => verify(user.accessToken, paymentId, reply)),
    );
    for (const r of results) expect(r.status).toBe(200);
    expect(await variant(item.id, item.sku)).toEqual({ onHand: 3, reserved: 0, available: 3 });
    expect(
      await OutboxEvent.countDocuments({ type: "payment.captured", aggregateId: paymentId }),
    ).toBe(1);
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
  });

  it("refuses a forged signature or a reply for another order", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    const reply = fake.pay(orderId);
    const captureCalls = fake.calls.capture;

    const forged = await verify(user.accessToken, paymentId, {
      ...reply,
      signature: "a".repeat(64),
    });
    expect(forged.status).toBe(400);
    const otherOrder = await verify(user.accessToken, paymentId, {
      ...reply,
      providerOrderId: "order_SOMETHINGELSE",
    });
    expect(otherOrder.status).toBe(400);
    const bad = await verify(user.accessToken, paymentId, { ...reply, signature: "not-hex" });
    expect(bad.status).toBe(400);

    expect(fake.calls.capture).toBe(captureCalls);
    expect((await Payment.findById(paymentId))?.status).toBe("PENDING");
    expect((await Checkout.findById(checkoutId))?.status).toBe("PENDING_PAYMENT");
  });

  it("records a failed try and lets the customer pay again on the same order", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);

    fake.pay(orderId, { status: "FAILED" });
    const failed = await request(app)
      .post(`/api/v1/payments/mine/${paymentId}/reconcile`)
      .set(bearer(user.accessToken))
      .expect(200);
    expect(failed.body.data).toMatchObject({
      status: "FAILED",
      lastError: { code: "BAD_REQUEST_ERROR", description: "Card declined by the bank" },
    });
    expect((await Checkout.findById(checkoutId))?.status).toBe("PENDING_PAYMENT");

    const res = await verify(user.accessToken, paymentId, fake.pay(orderId)).expect(200);
    expect(res.body.data).toMatchObject({ status: "CAPTURED", lastError: null });

    const admin = await createUserAndLogin(app, "ADMIN");
    const detail = await request(app)
      .get(`/api/v1/payments/${paymentId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(detail.body.data.attempts.map((a: { status: string }) => a.status)).toEqual([
      "FAILED",
      "CAPTURED",
    ]);
    const list = await request(app)
      .get("/api/v1/payments")
      .query({ checkoutId })
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(list.body.data).toHaveLength(1);
  });

  it("does not capture an authorised amount that differs from the checkout", async () => {
    const { user, total, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    const captureCalls = fake.calls.capture;
    const res = await verify(
      user.accessToken,
      paymentId,
      fake.pay(orderId, { amountPaise: total - 1 }),
    );
    expect(res.status).toBe(409);
    expect(fake.calls.capture).toBe(captureCalls);
    expect((await Checkout.findById(checkoutId))?.status).toBe("PENDING_PAYMENT");
  });

  // ---------- when things go wrong ----------

  it("never treats a capture timeout as a failure, and finishes it later", async () => {
    const { user, item, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    // razorpay captured the money but its answer never reached us
    fake.behaviour.capture = "lost-reply";
    const res = await verify(user.accessToken, paymentId, fake.pay(orderId)).expect(200);
    expect(res.body.data.status).toBe("AUTHORIZED");

    // while the capture is unresolved the checkout is locked
    expect(
      (
        await request(app)
          .post(`/api/v1/checkout/${checkoutId}/cancel`)
          .set(bearer(user.accessToken))
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post("/api/v1/checkout")
          .set(bearer(user.accessToken))
          .send({ shippingAddress: ADDRESS })
      ).status,
    ).toBe(409);
    // ...and even long after its time it is not released
    fake.behaviour.reads = "down";
    await sweepDueCheckouts(deps, later());
    expect((await Checkout.findById(checkoutId))?.status).toBe("PENDING_PAYMENT");
    expect(await variant(item.id, item.sku)).toEqual({ onHand: 5, reserved: 1, available: 4 });

    // the provider is back: the sweep sees the capture and fulfils the order
    fake.behaviour.reads = "ok";
    fake.behaviour.capture = "ok";
    await sweepDueCheckouts(deps, later());
    expect((await Checkout.findById(checkoutId))?.status).toBe("PAID");
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
    expect(await variant(item.id, item.sku)).toEqual({ onHand: 4, reserved: 0, available: 4 });
  });

  it("recovers a payment whose browser never came back (crash after provider success)", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    fake.pay(orderId); // authorised, but /verify is never called

    // reads never expire a checkout with a payment started: only the worker does
    const read = await request(app)
      .get(`/api/v1/checkout/${checkoutId}`)
      .set(bearer(user.accessToken));
    expect(read.body.data.status).toBe("PENDING_PAYMENT");

    await sweepDueCheckouts(deps, later());
    expect((await Checkout.findById(checkoutId))?.status).toBe("PAID");
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
  });

  it("gives up the lock when the provider refuses a capture", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    fake.behaviour.capture = "reject";
    // the bank approved it, but razorpay will not let us take it
    const reply = fake.pay(orderId);
    const res = await verify(user.accessToken, paymentId, reply).expect(200);
    expect(res.body.data.status).toBe("FAILED");
    expect((await Checkout.findById(checkoutId))?.capturingProviderPaymentId).toBeNull();
    await request(app)
      .post(`/api/v1/checkout/${checkoutId}/cancel`)
      .set(bearer(user.accessToken))
      .expect(200);
    expect((await Payment.findById(paymentId))?.status).toBe("CANCELLED");
  });

  it("expires an unpaid checkout and never captures a payment that comes too late", async () => {
    const { user, item, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);

    await sweepDueCheckouts(deps, later());
    expect((await Checkout.findById(checkoutId))?.status).toBe("EXPIRED");
    expect((await Payment.findById(paymentId))?.status).toBe("CANCELLED");
    expect(await variant(item.id, item.sku)).toEqual({ onHand: 5, reserved: 0, available: 5 });

    // the customer finishes paying in a window left open
    const captureCalls = fake.calls.capture;
    const reply = fake.pay(orderId);
    const res = await verify(user.accessToken, paymentId, reply);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/not charged/);
    expect(fake.calls.capture).toBe(captureCalls);
    expect(
      (await PaymentAttempt.findOne({ providerPaymentId: reply.providerPaymentId }))
        ?.notCapturedReason,
    ).toBe("CHECKOUT_CLOSED");
    expect((await start(user.accessToken, checkoutId)).status).toBe(409);
  });

  it("still expires on time when the provider cannot be reached (nothing was captured)", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId } = await startOk(user.accessToken, checkoutId);
    fake.behaviour.reads = "down";
    await sweepDueCheckouts(deps, later());
    expect((await Checkout.findById(checkoutId))?.status).toBe("EXPIRED");
    expect((await Payment.findById(paymentId))?.status).toBe("CANCELLED");
  });

  it("flags money captured by the provider for a closed checkout as needing a refund", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    await sweepDueCheckouts(deps, later());

    // e.g. auto-capture switched on in the razorpay dashboard
    const reply = fake.pay(orderId, { status: "CAPTURED" });
    const res = await verify(user.accessToken, paymentId, reply);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/refunded/);
    expect(
      (await PaymentAttempt.findOne({ providerPaymentId: reply.providerPaymentId }))
        ?.refundRequired,
    ).toBe(true);
    expect(
      await OutboxEvent.countDocuments({ type: "payment.refund_required", aggregateId: paymentId }),
    ).toBe(1);
  });

  it("lets an admin reconcile any payment", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, checkoutId);
    fake.pay(orderId);
    const admin = await createUserAndLogin(app, "ADMIN");
    const res = await request(app)
      .post(`/api/v1/payments/${paymentId}/reconcile`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(res.body.data.status).toBe("CAPTURED");
    expect(res.body.data.lastReconciledAt).toBeTruthy();
    expect(
      (
        await request(app)
          .post(`/api/v1/payments/${paymentId}/reconcile`)
          .set(bearer(seller.accessToken))
      ).status,
    ).toBe(403);
  });
});
