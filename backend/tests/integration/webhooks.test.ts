import type { Express } from "express";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { Checkout } from "../../src/models/checkout.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { Payment } from "../../src/models/payment.model.js";
import { PaymentProviderConfig } from "../../src/models/payment-provider-config.model.js";
import { Refund } from "../../src/models/refund.model.js";
import { WebhookEvent } from "../../src/models/webhook-event.model.js";
import { buildPaymentDeps } from "../../src/services/payment-provider.service.js";
import { createRazorpayProvider } from "../../src/services/providers/razorpay.provider.js";
import { processWebhookEvent, requeueWaitingWebhooks } from "../../src/services/webhook.service.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  createUserAndLogin,
  dropTestDb,
} from "../helpers/auth.js";
import { buyAndPay, createShop } from "../helpers/paid-order.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

describe("webhooks (integration, fake razorpay + fake stripe)", () => {
  const razorpay = createFakeProvider("RAZORPAY");
  const stripe = createFakeProvider("STRIPE");
  const { files } = buildAuthTestApp();
  const config = testConfig({ AUTH_RATE_LIMIT_MAX: "10000", RATE_LIMIT_MAX: "10000" });
  const queued: { id: string; replays: number }[] = [];
  const app: Express = createApp({
    config,
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    paymentProviders: [razorpay.provider, stripe.provider],
    enqueueWebhook: (event) => {
      queued.push(event);
      return Promise.resolve();
    },
  });
  const deps = buildPaymentDeps(config, silentLogger, [razorpay.provider, stripe.provider]);

  let shop: Awaited<ReturnType<typeof createShop>>;
  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;

  beforeAll(async () => {
    await connectTestDb();
    shop = await createShop(app);
    admin = await createUserAndLogin(app, "ADMIN");
  });
  afterAll(dropTestDb);

  beforeEach(async () => {
    for (const fake of [razorpay, stripe]) {
      fake.behaviour.capture = "ok";
      fake.behaviour.reads = "ok";
      fake.behaviour.refund = "ok";
      fake.behaviour.refundStatus = "PROCESSED";
    }
    queued.length = 0;
    await PaymentProviderConfig.deleteMany({});
  });

  // ---------- helpers ----------

  const send = (provider: "razorpay" | "stripe", hook: { body: string; headers: object }) =>
    request(app)
      .post(`/api/v1/webhooks/${provider}`)
      .set("content-type", "application/json")
      .set(hook.headers as Record<string, string>)
      .send(hook.body);

  // a checkout whose payment was started but the browser never came back
  const unpaid = async (fake = razorpay) => {
    const lamp = await shop.lamp(5, fake === stripe ? "USD" : "INR");
    return buyAndPay(app, fake, [{ productId: lamp.id, sku: lamp.sku }], { pay: false });
  };

  const eventFor = async (provider: "RAZORPAY" | "STRIPE", eventId: string) => {
    const event = await WebhookEvent.findOne({ provider, eventId });
    if (!event) throw new Error(`event ${eventId} not saved`);
    return event;
  };

  // ---------- ingestion ----------

  it("refuses bad signatures and stores nothing", async () => {
    const hook = razorpay.webhook(
      "payment.captured",
      { paymentId: "pay_x", orderId: "order_x" },
      {
        secret: "not_the_secret",
        eventId: "evt_forged",
      },
    );
    const res = await send("razorpay", hook);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/signature/);
    // a body changed after signing
    const real = razorpay.webhook("payment.captured", { paymentId: "pay_x" }, { eventId: "evt_x" });
    await send("razorpay", { ...real, body: real.body.replace("pay_x", "pay_y") }).expect(400);
    expect(
      await WebhookEvent.countDocuments({
        eventId: mongoose.trusted({ $in: ["evt_forged", "evt_x"] }),
      }),
    ).toBe(0);
    expect(queued).toHaveLength(0);

    await send("stripe", { body: "{}", headers: {} }).expect(400);
    await request(app).post("/api/v1/webhooks/paypal").send("{}").expect(400);
  });

  it("answers 503 when the provider has no webhook secret set", async () => {
    const noSecret = createApp({
      config,
      logger: silentLogger,
      healthChecks: {},
      storage: files.storage,
      sendEmail: () => Promise.resolve(),
      paymentProviders: [
        createRazorpayProvider({ keyId: "rzp_test_x", keySecret: "secret123", timeoutMs: 1_000 }),
      ],
    });
    const hook = razorpay.webhook("payment.captured", { paymentId: "pay_1" });
    await request(noSecret)
      .post("/api/v1/webhooks/razorpay")
      .set(hook.headers)
      .send(hook.body)
      .expect(503);
    // a provider without keys has no endpoint at all
    await request(noSecret)
      .post("/api/v1/webhooks/stripe")
      .set("stripe-signature", "t=1,v1=x")
      .send("{}")
      .expect(404);
  });

  // ---------- processing ----------

  it("captures a payment whose browser never came back, from the webhook", async () => {
    const { paymentId, providerOrderId, checkoutId } = await unpaid();
    const paid = razorpay.pay(providerOrderId);
    const hook = razorpay.webhook(
      "payment.authorized",
      { paymentId: paid.providerPaymentId, orderId: providerOrderId },
      { eventId: "evt_auth_1" },
    );

    const res = await send("razorpay", hook).expect(200);
    expect(res.body.data).toEqual({ received: true, duplicate: false });
    // saved and queued before the answer
    const event = await eventFor("RAZORPAY", "evt_auth_1");
    expect(event).toMatchObject({ status: "RECEIVED", providerPaymentId: paid.providerPaymentId });
    expect(queued).toEqual([{ id: event._id.toString(), replays: 0 }]);
    // nothing changed until the worker runs
    expect((await Payment.findById(paymentId))?.status).toBe("PENDING");

    expect(await processWebhookEvent(event._id.toString(), deps)).toBe("PROCESSED");
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
    expect((await Checkout.findById(checkoutId))?.status).toBe("PAID");
    expect(await WebhookEvent.findById(event._id)).toMatchObject({
      status: "PROCESSED",
      attempts: 1,
      result: "Payment CAPTURED",
    });
  });

  it("stores a duplicate event once and never acts on it twice", async () => {
    const { paymentId, providerOrderId } = await unpaid();
    const paid = razorpay.pay(providerOrderId);
    const hook = razorpay.webhook(
      "payment.captured",
      { paymentId: paid.providerPaymentId, orderId: providerOrderId },
      { eventId: "evt_dup_1" },
    );
    const captures = razorpay.calls.capture;

    const answers = await Promise.all([send("razorpay", hook), send("razorpay", hook)]);
    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    expect(answers.map((r) => r.body.data.duplicate as boolean).sort()).toEqual([false, true]);
    expect(await WebhookEvent.countDocuments({ eventId: "evt_dup_1" })).toBe(1);
    const event = await eventFor("RAZORPAY", "evt_dup_1");
    expect(event.duplicates).toBe(1);

    // even if the worker runs it twice
    await Promise.all([
      processWebhookEvent(event._id.toString(), deps),
      processWebhookEvent(event._id.toString(), deps),
    ]);
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
    // both runs may ask the provider to capture (it captures once and refuses
    // the second), but the money is recorded and the order fulfilled only once
    expect(razorpay.calls.capture - captures).toBeLessThanOrEqual(2);
    expect(
      await OutboxEvent.countDocuments({ type: "payment.captured", aggregateId: paymentId }),
    ).toBe(1);

    // sent again after it was processed: acknowledged, not queued
    queued.length = 0;
    const late = await send("razorpay", hook).expect(200);
    expect(late.body.data.duplicate).toBe(true);
    expect(queued).toHaveLength(0);
  });

  it("does not let an older event undo a newer one", async () => {
    const { paymentId, providerOrderId } = await unpaid();
    // a declined card, then a good one
    const declined = razorpay.pay(providerOrderId, { status: "FAILED" });
    const good = razorpay.pay(providerOrderId);
    const capturedHook = razorpay.webhook("payment.captured", {
      paymentId: good.providerPaymentId,
      orderId: providerOrderId,
    });
    const failedHook = razorpay.webhook("payment.failed", {
      paymentId: declined.providerPaymentId,
      orderId: providerOrderId,
    });

    // the "captured" event arrives first, the old "failed" one after it
    await send("razorpay", capturedHook).expect(200);
    await send("razorpay", failedHook).expect(200);
    for (const { id } of queued) await processWebhookEvent(id, deps);
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
  });

  it("finishes refunds from refund webhooks, in any order", async () => {
    const lamp = await shop.lamp();
    const { orderId, providerPaymentId } = await buyAndPay(app, razorpay, [
      { productId: lamp.id, sku: lamp.sku },
    ]);
    razorpay.behaviour.refundStatus = "PENDING";
    const issued = await request(app)
      .post("/api/v1/refunds/issue")
      .set(bearer(admin.accessToken))
      .set("Idempotency-Key", `issue-${orderId}`)
      .send({ orderId, amountPaise: 1_000, reason: "OTHER" })
      .expect(201);
    const refundId = issued.body.data.id as string;
    const providerRefundId = issued.body.data.providerRefundId as string;
    expect(issued.body.data.status).toBe("PROCESSING");

    razorpay.settleRefund(providerRefundId, "PROCESSED");
    const ids = {
      paymentId: providerPaymentId ?? "",
      refundId: providerRefundId,
      receipt: refundId,
    };
    // "processed" first, then the older "created"
    await send("razorpay", razorpay.webhook("refund.processed", ids)).expect(200);
    await send("razorpay", razorpay.webhook("refund.created", ids)).expect(200);
    for (const { id } of queued) await processWebhookEvent(id, deps);

    expect(await Refund.findById(refundId)).toMatchObject({ status: "SUCCEEDED" });
    const events = await WebhookEvent.find({ providerRefundId });
    expect(events.map((e) => e.status)).toEqual(["PROCESSED", "PROCESSED"]);
  });

  it("ignores events about payments and refunds that are not ours", async () => {
    await send(
      "razorpay",
      razorpay.webhook(
        "payment.captured",
        { paymentId: "pay_other", orderId: "order_other" },
        {
          eventId: "evt_foreign",
        },
      ),
    ).expect(200);
    await send(
      "razorpay",
      razorpay.webhook(
        "refund.processed",
        { paymentId: "pay_other", refundId: "rfnd_other" },
        {
          eventId: "evt_foreign_refund",
        },
      ),
    ).expect(200);
    await send(
      "razorpay",
      razorpay.webhook("settlement.processed", {}, { eventId: "evt_settlement" }),
    ).expect(200);
    for (const { id } of queued) await processWebhookEvent(id, deps);

    expect((await eventFor("RAZORPAY", "evt_foreign")).result).toBe("No matching payment");
    expect((await eventFor("RAZORPAY", "evt_foreign_refund")).result).toBe("No matching refund");
    expect((await eventFor("RAZORPAY", "evt_settlement")).status).toBe("IGNORED");
  });

  it("takes stripe events signed the stripe way", async () => {
    const { paymentId, providerOrderId } = await unpaid(stripe);
    const paid = stripe.pay(providerOrderId);
    const hook = stripe.webhook("charge.succeeded", {
      paymentId: paid.providerPaymentId,
      orderId: providerOrderId,
    });
    await send("stripe", hook).expect(200);
    // a replayed request with a signature older than 5 minutes
    const old = stripe.webhook(
      "charge.succeeded",
      { paymentId: paid.providerPaymentId, orderId: providerOrderId },
      { at: new Date(Date.now() - 10 * 60_000) },
    );
    await send("stripe", old).expect(400);

    for (const { id } of queued) await processWebhookEvent(id, deps);
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
  });

  // ---------- failure, dead letter and replay ----------

  it("retries while the provider is down, then dead-letters, then replays", async () => {
    const { paymentId, providerOrderId } = await unpaid();
    const paid = razorpay.pay(providerOrderId);
    await send(
      "razorpay",
      razorpay.webhook(
        "payment.authorized",
        { paymentId: paid.providerPaymentId, orderId: providerOrderId },
        { eventId: "evt_dead_1" },
      ),
    ).expect(200);
    const id = (await eventFor("RAZORPAY", "evt_dead_1"))._id.toString();

    razorpay.behaviour.reads = "down";
    await expect(processWebhookEvent(id, deps)).rejects.toThrow();
    expect(await WebhookEvent.findById(id)).toMatchObject({ status: "RECEIVED", attempts: 1 });
    expect((await WebhookEvent.findById(id))?.lastError).toBeTruthy();

    // left waiting: the sweep queues it again
    queued.length = 0;
    const requeued = await requeueWaitingWebhooks(
      (event) => {
        queued.push(event);
        return Promise.resolve();
      },
      new Date(Date.now() + 5 * 60_000),
    );
    expect(requeued).toBeGreaterThanOrEqual(1);
    expect(queued.map((q) => q.id)).toContain(id);

    // the last retry fails too: DEAD
    await expect(processWebhookEvent(id, deps, { final: true })).rejects.toThrow();
    expect(await WebhookEvent.findById(id)).toMatchObject({ status: "DEAD", attempts: 2 });

    const dead = await request(app)
      .get("/api/v1/webhook-events")
      .query({ status: "DEAD" })
      .set(bearer(admin.accessToken))
      .expect(200);
    expect((dead.body.data as { id: string }[]).map((e) => e.id)).toContain(id);

    // the provider is back: an admin replays it
    razorpay.behaviour.reads = "ok";
    queued.length = 0;
    const replay = await request(app)
      .post(`/api/v1/webhook-events/${id}/replay`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(replay.body.data).toMatchObject({ status: "RECEIVED", replays: 1 });
    expect(queued).toEqual([{ id, replays: 1 }]);
    expect(await AuditLog.countDocuments({ action: "webhook_event.replayed", targetId: id })).toBe(
      1,
    );
    // already waiting: a second replay is refused
    await request(app)
      .post(`/api/v1/webhook-events/${id}/replay`)
      .set(bearer(admin.accessToken))
      .expect(409);

    expect(await processWebhookEvent(id, deps)).toBe("PROCESSED");
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
    const one = await request(app)
      .get(`/api/v1/webhook-events/${id}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(one.body.data).toMatchObject({ status: "PROCESSED", attempts: 3, replays: 1 });
  });

  it("keeps the inbox for admins only", async () => {
    const customer = await createUserAndLogin(app, "CUSTOMER");
    await request(app).get("/api/v1/webhook-events").set(bearer(customer.accessToken)).expect(403);
    await request(app)
      .get("/api/v1/webhook-events")
      .set(bearer(shop.seller.accessToken))
      .expect(403);
    await request(app).get("/api/v1/webhook-events").expect(401);
  });
});
