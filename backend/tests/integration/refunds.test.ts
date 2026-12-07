import type { Express } from "express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { DownloadGrant } from "../../src/models/download-grant.model.js";
import { Order } from "../../src/models/order.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { PaymentAttempt } from "../../src/models/payment-attempt.model.js";
import { Payment } from "../../src/models/payment.model.js";
import { Product } from "../../src/models/product.model.js";
import { Refund } from "../../src/models/refund.model.js";
import { buildPaymentDeps } from "../../src/services/payment-provider.service.js";
import { reconcilePayment } from "../../src/services/payment.service.js";
import { syncRefunds } from "../../src/services/refund.service.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  createUserAndLogin,
  dropTestDb,
} from "../helpers/auth.js";
import { ADDRESS, buyAndPay, createShop } from "../helpers/paid-order.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

// well past every wait in the refund engine
const later = () => new Date(Date.now() + 10 * 60_000);

describe("refunds (integration, fake razorpay)", () => {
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

  let shop: Awaited<ReturnType<typeof createShop>>;
  let otherShop: Awaited<ReturnType<typeof createShop>>;
  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;
  let ebookId: string;

  beforeAll(async () => {
    await connectTestDb();
    shop = await createShop(app);
    otherShop = await createShop(app, "Other Store");
    admin = await createUserAndLogin(app, "ADMIN");
    ebookId = await shop.ebook();
  });
  afterAll(dropTestDb);

  beforeEach(() => {
    fake.behaviour.capture = "ok";
    fake.behaviour.reads = "ok";
    fake.behaviour.refund = "ok";
    fake.behaviour.refundStatus = "PROCESSED";
  });

  // ---------- helpers ----------

  const paidLampOrder = async (quantity = 1) => {
    const lamp = await shop.lamp(5);
    const paid = await buyAndPay(app, fake, [{ productId: lamp.id, sku: lamp.sku, quantity }]);
    return { ...paid, lamp };
  };

  const ask = (token: string, body: Record<string, unknown>, key: string = randomUUID()) =>
    request(app)
      .post("/api/v1/refunds")
      .set(bearer(token))
      .set("Idempotency-Key", key)
      .send({ reason: "CHANGED_MIND", ...body });

  const approve = (token: string, refundId: string) =>
    request(app).post(`/api/v1/refunds/${refundId}/approve`).set(bearer(token)).send({});

  const issue = (body: Record<string, unknown>) =>
    request(app)
      .post("/api/v1/refunds/issue")
      .set(bearer(admin.accessToken))
      .set("Idempotency-Key", randomUUID())
      .send({ reason: "DAMAGED_OR_DEFECTIVE", ...body });

  const variant = async (productId: string, sku: string) => {
    const v = (await Product.findById(productId))?.physical?.variants.find((x) => x.sku === sku);
    return { onHand: v?.onHand, reserved: v?.reserved, available: v?.available };
  };

  // ---------- the happy path ----------

  it("refunds part of an order after the seller approves, then the rest", async () => {
    const { user, orderId, paymentId, total, lamp } = await paidLampOrder(2);
    const part = Math.floor(total / 4);

    const asked = await ask(user.accessToken, { orderId, amountPaise: part, note: "One is bent" });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body.data).toMatchObject({ status: "REQUESTED", amountPaise: part });
    const refundId = asked.body.data.id as string;
    expect((await Order.findById(orderId))?.refundPendingPaise).toBe(part);
    // nothing has been sent to the provider yet
    expect(fake.refunds.size).toBe(0);

    // the seller sees it and approves; the money goes back at once
    const list = await request(app)
      .get("/api/v1/refunds/selling")
      .set(bearer(shop.seller.accessToken))
      .expect(200);
    expect((list.body.data as { id: string }[]).map((r) => r.id)).toContain(refundId);
    const approved = await approve(shop.seller.accessToken, refundId);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data).toMatchObject({ status: "SUCCEEDED" });
    const split = approved.body.data as {
      commissionReversalPaise: number;
      taxReversalPaise: number;
      sellerAdjustmentPaise: number;
    };
    expect(split.commissionReversalPaise).toBeGreaterThan(0);
    expect(
      split.commissionReversalPaise + split.taxReversalPaise + split.sellerAdjustmentPaise,
    ).toBe(part);

    let order = await Order.findById(orderId);
    expect(order).toMatchObject({
      status: "PARTIALLY_REFUNDED",
      refundedPaise: part,
      refundPendingPaise: 0,
    });
    expect(await Payment.findById(paymentId)).toMatchObject({
      status: "PARTIALLY_REFUNDED",
      refundedPaise: part,
    });
    // a partial refund puts nothing back on the shelf
    expect(await variant(lamp.id, lamp.sku)).toEqual({ onHand: 3, reserved: 0, available: 3 });

    // reconciling a partly refunded payment must not mistake it for late money
    const payment = await Payment.findById(paymentId);
    if (!payment) throw new Error("no payment");
    await reconcilePayment(payment, deps);
    expect((await Payment.findById(paymentId))?.status).toBe("PARTIALLY_REFUNDED");
    expect(await PaymentAttempt.countDocuments({ paymentId, refundRequired: true })).toBe(0);

    // the rest, without an amount = everything left
    const rest = await ask(user.accessToken, { orderId });
    expect(rest.body.data.amountPaise).toBe(total - part);
    await approve(admin.accessToken, rest.body.data.id as string).expect(200);

    order = await Order.findById(orderId);
    expect(order).toMatchObject({ status: "REFUNDED", refundedPaise: total });
    expect(await Payment.findById(paymentId)).toMatchObject({
      status: "REFUNDED",
      refundedPaise: total,
    });
    // fully refunded: the two lamps are back in stock
    expect(await variant(lamp.id, lamp.sku)).toEqual({ onHand: 5, reserved: 0, available: 5 });
    // the two splits add up to the order's commission
    const refunds = await Refund.find({ orderId, status: "SUCCEEDED" });
    expect(refunds.reduce((s, r) => s + (r.commissionReversalPaise ?? 0), 0)).toBe(
      order?.totals.commissionPaise,
    );
    expect(refunds.reduce((s, r) => s + (r.taxReversalPaise ?? 0), 0)).toBe(order?.totals.taxPaise);
    expect(
      await OutboxEvent.countDocuments({ type: "refund.succeeded", "payload.orderId": orderId }),
    ).toBe(2);

    // nothing left
    const none = await ask(user.accessToken, { orderId });
    expect(none.status).toBe(409);
  });

  it("revokes downloads when a digital order is fully refunded", async () => {
    const { user, orderId } = await buyAndPay(app, fake, [{ productId: ebookId }]);
    const order = await Order.findById(orderId);
    const itemId = order?.items[0]?._id.toString() ?? "";
    const download = () =>
      request(app)
        .get(`/api/v1/orders/mine/${orderId}/items/${itemId}/download`)
        .set(bearer(user.accessToken));
    await download().expect(200);

    const refund = await issue({ orderId });
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    expect(refund.body.data.status).toBe("SUCCEEDED");
    expect(await AuditLog.countDocuments({ action: "refund.issued" })).toBeGreaterThan(0);

    expect((await download()).status).toBe(409);
    expect((await DownloadGrant.findOne({ orderId }))?.revokedAt).toBeInstanceOf(Date);
  });

  // ---------- limits and concurrency ----------

  it("never refunds more than was paid, even with many requests at once", async () => {
    const { user, orderId, total } = await paidLampOrder();
    const big = await ask(user.accessToken, { orderId, amountPaise: total + 1 });
    expect(big.status).toBe(409);

    const share = Math.floor(total * 0.4);
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => ask(user.accessToken, { orderId, amountPaise: share })),
    );
    const created = results.filter((r) => r.status === 201);
    expect(created).toHaveLength(2);
    for (const r of results.filter((x) => x.status !== 201)) expect(r.status).toBe(409);
    expect((await Order.findById(orderId))?.refundPendingPaise).toBe(2 * share);
    expect(await Refund.countDocuments({ orderId })).toBe(2);
  });

  it("replays a repeated request instead of reserving twice", async () => {
    const { user, orderId } = await paidLampOrder();
    const key = randomUUID();
    const first = await ask(user.accessToken, { orderId, amountPaise: 1_000 }, key).expect(201);
    const again = await ask(user.accessToken, { orderId, amountPaise: 1_000 }, key).expect(201);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect((await Order.findById(orderId))?.refundPendingPaise).toBe(1_000);
    await request(app)
      .post("/api/v1/refunds")
      .set(bearer(user.accessToken))
      .send({ orderId, reason: "OTHER" })
      .expect(400);
  });

  it("frees the amount when a request is rejected or cancelled", async () => {
    const { user, orderId, providerPaymentId } = await paidLampOrder();
    const one = await ask(user.accessToken, { orderId, amountPaise: 1_000 });
    const two = await ask(user.accessToken, { orderId, amountPaise: 2_000 });

    // a reason is required to reject
    await request(app)
      .post(`/api/v1/refunds/${one.body.data.id as string}/reject`)
      .set(bearer(shop.seller.accessToken))
      .send({})
      .expect(400);
    const rejected = await request(app)
      .post(`/api/v1/refunds/${one.body.data.id as string}/reject`)
      .set(bearer(shop.seller.accessToken))
      .send({ note: "Item was used" })
      .expect(200);
    expect(rejected.body.data).toMatchObject({ status: "REJECTED", decisionNote: "Item was used" });

    await request(app)
      .post(`/api/v1/refunds/mine/${two.body.data.id as string}/cancel`)
      .set(bearer(user.accessToken))
      .expect(200);
    expect((await Order.findById(orderId))?.refundPendingPaise).toBe(0);

    // decided once only
    await approve(shop.seller.accessToken, one.body.data.id as string).expect(409);
    // nothing ever reached the provider
    expect([...fake.refunds.values()].some((r) => r.paymentId === providerPaymentId)).toBe(false);
  });

  // ---------- who may do what ----------

  it("keeps customers to their own orders and sellers to their own stores", async () => {
    const { user, orderId } = await paidLampOrder();
    const stranger = await createUserAndLogin(app, "CUSTOMER");
    expect((await ask(stranger.accessToken, { orderId })).status).toBe(404);

    const asked = await ask(user.accessToken, { orderId, amountPaise: 1_000 });
    const refundId = asked.body.data.id as string;
    // another store's seller cannot see or decide it
    expect((await approve(otherShop.seller.accessToken, refundId)).status).toBe(404);
    const theirs = await request(app)
      .get("/api/v1/refunds/selling")
      .set(bearer(otherShop.seller.accessToken))
      .expect(200);
    expect((theirs.body.data as { id: string }[]).map((r) => r.id)).not.toContain(refundId);
    // customers cannot approve, nor see other people's refunds
    expect((await approve(user.accessToken, refundId)).status).toBe(403);
    await request(app)
      .get(`/api/v1/refunds/mine/${refundId}`)
      .set(bearer(stranger.accessToken))
      .expect(404);
    await request(app).get("/api/v1/refunds").set(bearer(user.accessToken)).expect(403);
    await request(app).get("/api/v1/refunds").set(bearer(shop.seller.accessToken)).expect(403);

    const all = await request(app)
      .get("/api/v1/refunds")
      .query({ orderId })
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(all.body.data[0]).toMatchObject({ id: refundId, provider: "RAZORPAY" });
  });

  it("only lets customers ask within the refund window", async () => {
    const { user, orderId } = await paidLampOrder();
    await Order.updateOne(
      { _id: orderId },
      { $set: { paidAt: new Date(Date.now() - 31 * 24 * 60 * 60_000) } },
    );
    const res = await ask(user.accessToken, { orderId });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/30 days/);
    // an admin can still refund
    expect((await issue({ orderId })).body.data.status).toBe("SUCCEEDED");
  });

  it("refuses unpaid orders", async () => {
    const lamp = await shop.lamp();
    const unpaid = await buyAndPay(app, fake, [{ productId: lamp.id, sku: lamp.sku }], {
      pay: false,
    });
    expect((await ask(unpaid.user.accessToken, { orderId: unpaid.orderId })).status).toBe(409);
  });

  // ---------- provider failures (refund retry) ----------

  it("re-sends a refund the provider never received", async () => {
    const { orderId } = await paidLampOrder();
    fake.behaviour.refund = "timeout";
    const before = fake.calls.refund;
    const res = await issue({ orderId, amountPaise: 1_000 });
    // no answer is not a failure: it stays PROCESSING, the amount stays reserved
    expect(res.body.data).toMatchObject({ status: "PROCESSING", providerRefundId: null });
    expect(res.body.data.lastError).not.toBeNull();
    expect((await Order.findById(orderId))?.refundPendingPaise).toBe(1_000);

    fake.behaviour.refund = "ok";
    // too soon: a slow first send could still land, so nothing is sent again
    await syncRefunds(deps, new Date(Date.now() + 1_000));
    expect(fake.calls.refund - before).toBe(1);

    await syncRefunds(deps, later());
    expect(fake.calls.refund - before).toBe(2);
    const refund = await Refund.findById(res.body.data.id);
    expect(refund).toMatchObject({ status: "SUCCEEDED", submitAttempts: 2 });
    expect((await Order.findById(orderId))?.refundedPaise).toBe(1_000);
  });

  it("finds a refund whose reply was lost instead of refunding twice", async () => {
    const { orderId, providerPaymentId } = await paidLampOrder();
    fake.behaviour.refund = "lost-reply";
    const before = fake.calls.refund;
    const res = await issue({ orderId, amountPaise: 1_500 });
    expect(res.body.data.status).toBe("PROCESSING");

    fake.behaviour.refund = "ok";
    await syncRefunds(deps, later());
    expect(fake.calls.refund - before).toBe(1);
    const atProvider = [...fake.refunds.values()].filter((r) => r.paymentId === providerPaymentId);
    expect(atProvider).toHaveLength(1);
    const refund = await Refund.findById(res.body.data.id);
    expect(refund).toMatchObject({ status: "SUCCEEDED", providerRefundId: atProvider[0]?.id });
  });

  it("marks a refused refund FAILED, frees the amount, and lets an admin retry", async () => {
    const { orderId } = await paidLampOrder();
    fake.behaviour.refund = "reject";
    const res = await issue({ orderId, amountPaise: 2_000 });
    expect(res.body.data).toMatchObject({ status: "FAILED" });
    expect(res.body.data.lastError.description).toMatch(/not allowed/);
    expect((await Order.findById(orderId))?.refundPendingPaise).toBe(0);
    expect(
      await OutboxEvent.countDocuments({ type: "refund.failed", aggregateId: res.body.data.id }),
    ).toBe(1);

    fake.behaviour.refund = "ok";
    const retried = await request(app)
      .post(`/api/v1/refunds/${res.body.data.id as string}/retry`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(retried.body.data).toMatchObject({ status: "SUCCEEDED", submitAttempts: 2 });
    expect(await AuditLog.countDocuments({ action: "refund.retried" })).toBeGreaterThan(0);
    await request(app)
      .post(`/api/v1/refunds/${res.body.data.id as string}/retry`)
      .set(bearer(admin.accessToken))
      .expect(409);
  });

  it("waits for a pending refund and keeps checking while the provider is down", async () => {
    const { orderId } = await paidLampOrder();
    fake.behaviour.refundStatus = "PENDING";
    const res = await issue({ orderId, amountPaise: 1_000 });
    expect(res.body.data).toMatchObject({ status: "PROCESSING", providerStatus: "PENDING" });
    const refundId = res.body.data.id as string;

    fake.behaviour.reads = "down";
    await syncRefunds(deps, later());
    expect((await Refund.findById(refundId))?.status).toBe("PROCESSING");
    await request(app)
      .post(`/api/v1/refunds/${refundId}/sync`)
      .set(bearer(admin.accessToken))
      .expect(503);

    fake.behaviour.reads = "ok";
    fake.settleRefund(res.body.data.providerRefundId as string, "PROCESSED");
    const synced = await request(app)
      .post(`/api/v1/refunds/${refundId}/sync`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(synced.body.data.status).toBe("SUCCEEDED");
  });

  // ---------- recovery refunds ----------

  it("gives back money captured for a checkout that had already closed", async () => {
    const lamp = await shop.lamp();
    const user = await createUserAndLogin(app, "CUSTOMER");
    await request(app)
      .post("/api/v1/cart/items")
      .set(bearer(user.accessToken))
      .send({ productId: lamp.id, sku: lamp.sku, quantity: 1 })
      .expect(200);
    const checkout = await request(app)
      .post("/api/v1/checkout")
      .set(bearer(user.accessToken))
      .send({ shippingAddress: ADDRESS })
      .expect(201);
    const checkoutId = checkout.body.data.id as string;
    const started = await request(app)
      .post("/api/v1/payments")
      .set(bearer(user.accessToken))
      .set("Idempotency-Key", randomUUID())
      .send({ checkoutId })
      .expect(200);
    const paymentId = started.body.data.payment.id as string;
    const orderId = started.body.data.providerCheckout.orderId as string;

    await request(app)
      .post(`/api/v1/checkout/${checkoutId}/cancel`)
      .set(bearer(user.accessToken))
      .expect(200);
    // the provider captured on its own after the checkout closed
    const paid = fake.pay(orderId, { status: "CAPTURED" });
    await request(app)
      .post(`/api/v1/payments/mine/${paymentId}/verify`)
      .set(bearer(user.accessToken))
      .send(paid)
      .expect(409);
    expect(
      (await PaymentAttempt.findOne({ providerPaymentId: paid.providerPaymentId }))?.refundRequired,
    ).toBe(true);

    const first = await syncRefunds(deps, later());
    expect(first.recovered).toBeGreaterThanOrEqual(1);
    const refund = await Refund.findOne({ providerPaymentId: paid.providerPaymentId });
    expect(refund).toMatchObject({
      kind: "RECOVERY",
      status: "SUCCEEDED",
      reason: "PAYMENT_RECOVERY",
      amountPaise: started.body.data.payment.amountPaise,
    });
    expect(
      (await PaymentAttempt.findOne({ providerPaymentId: paid.providerPaymentId }))?.refundId,
    ).toEqual(refund?._id);

    // the next run makes no second one
    await syncRefunds(deps, later());
    expect(await Refund.countDocuments({ providerPaymentId: paid.providerPaymentId })).toBe(1);
    // the customer does not see it as an order refund; admins do
    const mine = await request(app)
      .get("/api/v1/refunds/mine")
      .set(bearer(user.accessToken))
      .expect(200);
    expect(mine.body.data).toHaveLength(0);
    // and cannot widen the filter
    const widened = await request(app)
      .get("/api/v1/refunds/mine")
      .query({ kind: "RECOVERY" })
      .set(bearer(user.accessToken))
      .expect(200);
    expect(widened.body.data).toHaveLength(0);
  });
});
