import type { Express } from "express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { Checkout } from "../../src/models/checkout.model.js";
import { IdempotencyRecord } from "../../src/models/idempotency-record.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { PaymentAttempt } from "../../src/models/payment-attempt.model.js";
import { PaymentProviderConfig } from "../../src/models/payment-provider-config.model.js";
import { Payment } from "../../src/models/payment.model.js";
import { buildPaymentDeps } from "../../src/services/payment-provider.service.js";
import { reconcileStuckPayments } from "../../src/services/payment.service.js";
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
  physicalProduct,
  uniqueSku,
} from "../helpers/marketplace.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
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

describe("payment orchestration (integration, fake razorpay + fake stripe)", () => {
  const razorpay = createFakeProvider("RAZORPAY");
  const stripe = createFakeProvider("STRIPE");
  const { files } = buildAuthTestApp();
  // two "no answer"s in a row and a provider is taken out of routing
  const config = testConfig({
    AUTH_RATE_LIMIT_MAX: "10000",
    RATE_LIMIT_MAX: "10000",
    PROVIDER_FAILURE_THRESHOLD: "2",
  });
  const app: Express = createApp({
    config,
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    paymentProviders: [razorpay.provider, stripe.provider],
  });
  const deps = buildPaymentDeps(config, silentLogger, [razorpay.provider, stripe.provider]);

  let seller: Awaited<ReturnType<typeof createSellerAndLogin>>;
  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;
  let storeId: string;

  beforeAll(async () => {
    await connectTestDb();
    seller = await createSellerAndLogin(app);
    admin = await createUserAndLogin(app, "ADMIN");
    storeId = (await createStoreViaApi(app, seller.accessToken, "Asha Crafts")).id;
  });
  afterAll(dropTestDb);

  beforeEach(async () => {
    for (const fake of [razorpay, stripe]) {
      fake.behaviour.createOrder = "ok";
      fake.behaviour.capture = "ok";
      fake.behaviour.reads = "ok";
    }
    // default routing and healthy providers for every test
    await PaymentProviderConfig.deleteMany({});
  });

  // ---------- helpers ----------

  const openCheckout = async (currency: "INR" | "USD" = "INR") => {
    const user = await createUserAndLogin(app, "CUSTOMER");
    const sku = uniqueSku("LAMP");
    const product = await createProductViaApi(
      app,
      seller.accessToken,
      physicalProduct(storeId, {
        currency,
        variants: [{ sku, title: "Standard", pricePaise: 20_000, stock: 5 }],
      }),
    );
    await request(app)
      .post("/api/v1/cart/items")
      .set(bearer(user.accessToken))
      .send({ productId: product.id, sku, quantity: 1 })
      .expect(200);
    const res = await request(app)
      .post("/api/v1/checkout")
      .set(bearer(user.accessToken))
      .send({ shippingAddress: ADDRESS })
      .expect(201);
    return { user, checkoutId: res.body.data.id as string };
  };

  const start = (token: string, body: Record<string, unknown>, key: string = randomUUID()) =>
    request(app).post("/api/v1/payments").set(bearer(token)).set("Idempotency-Key", key).send(body);

  const startOk = async (token: string, body: Record<string, unknown>) => {
    const res = await start(token, body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return {
      paymentId: res.body.data.payment.id as string,
      orderId: res.body.data.providerCheckout.orderId as string,
      checkout: res.body.data.providerCheckout as Record<string, unknown>,
    };
  };

  const switchProvider = (token: string, paymentId: string, body: Record<string, unknown> = {}) =>
    request(app)
      .post(`/api/v1/payments/mine/${paymentId}/switch-provider`)
      .set(bearer(token))
      .set("Idempotency-Key", randomUUID())
      .send(body);

  const verify = (token: string, paymentId: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/payments/mine/${paymentId}/verify`).set(bearer(token)).send(body);

  const reconcile = (token: string, paymentId: string) =>
    request(app).post(`/api/v1/payments/mine/${paymentId}/reconcile`).set(bearer(token));

  const patchProvider = (provider: string, body: Record<string, unknown>) =>
    request(app)
      .patch(`/api/v1/payment-providers/${provider}`)
      .set(bearer(admin.accessToken))
      .send(body);

  // ---------- routing ----------

  describe("gateway routing", () => {
    it("sends INR to razorpay and USD to stripe (with the stripe client secret)", async () => {
      const inr = await openCheckout("INR");
      const a = await startOk(inr.user.accessToken, { checkoutId: inr.checkoutId });
      expect(a.checkout).toMatchObject({
        provider: "RAZORPAY",
        key: "rzp_test_fakekey",
        clientSecret: null,
        currency: "INR",
      });

      const usd = await openCheckout("USD");
      const b = await startOk(usd.user.accessToken, { checkoutId: usd.checkoutId });
      expect(b.checkout).toMatchObject({
        provider: "STRIPE",
        key: "pk_test_fakekey",
        currency: "USD",
      });
      expect(b.orderId).toMatch(/^pi_/);
      expect(b.checkout.clientSecret).toBe(`${b.orderId}_secret_fake`);

      // asked again: the same order, and stripe's secret is fetched again (never stored)
      const again = await start(usd.user.accessToken, { checkoutId: usd.checkoutId }).expect(200);
      expect(again.body.data.providerCheckout.orderId).toBe(b.orderId);
      expect(again.body.data.providerCheckout.clientSecret).toBe(b.checkout.clientSecret);
      const saved = await Payment.findById(b.paymentId).lean();
      expect(JSON.stringify(saved)).not.toContain("secret");
      // nor in the stored idempotency answers (kept for a day)
      const records = await IdempotencyRecord.find({ scope: "payments.start" }).lean();
      expect(records.length).toBeGreaterThan(0);
      expect(JSON.stringify(records)).not.toContain("_secret_");
    });

    it("follows the admin's settings and explains when nothing fits", async () => {
      await patchProvider("RAZORPAY", { enabled: false }).expect(200);

      const card = await openCheckout();
      const ok = await startOk(card.user.accessToken, {
        checkoutId: card.checkoutId,
        method: "CARD",
      });
      expect(ok.checkout.provider).toBe("STRIPE");

      // stripe here takes cards only, and razorpay is off
      const upi = await openCheckout();
      const res = await start(upi.user.accessToken, { checkoutId: upi.checkoutId, method: "UPI" });
      expect(res.status).toBe(503);
      expect(res.body.error.details).toEqual(
        expect.arrayContaining([
          { path: "providers.RAZORPAY", message: "DISABLED" },
          { path: "providers.STRIPE", message: "METHOD" },
        ]),
      );
      // nothing was half-made
      expect(await Payment.findOne({ checkoutId: upi.checkoutId })).toBeNull();
    });

    it("limits a provider to the countries the admin lists", async () => {
      await patchProvider("RAZORPAY", { countries: ["in"] }).expect(200);
      const one = await openCheckout();
      const res = await startOk(one.user.accessToken, {
        checkoutId: one.checkoutId,
        country: "US",
      });
      expect(res.checkout.provider).toBe("STRIPE");
    });
  });

  // ---------- stripe end to end ----------

  it("takes a stripe payment end to end, confirmed only by asking stripe", async () => {
    const { user, checkoutId } = await openCheckout("USD");
    const { paymentId, orderId } = await startOk(user.accessToken, { checkoutId });

    // stripe gives the browser no signature: a made-up one is refused
    const paid = stripe.pay(orderId);
    await verify(user.accessToken, paymentId, {
      providerOrderId: orderId,
      providerPaymentId: paid.providerPaymentId,
      signature: "a".repeat(64),
    }).expect(400);

    const before = stripe.calls.capture;
    const res = await verify(user.accessToken, paymentId, { providerOrderId: orderId });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ status: "CAPTURED", provider: "STRIPE" });
    expect(stripe.calls.capture - before).toBe(1);
    expect((await Checkout.findById(checkoutId))?.status).toBe("PAID");

    // half the pair is not accepted
    await verify(user.accessToken, paymentId, {
      providerOrderId: orderId,
      providerPaymentId: paid.providerPaymentId,
    }).expect(400);
  });

  // ---------- idempotency ----------

  describe("Idempotency-Key", () => {
    it("is required to start a payment", async () => {
      const { user, checkoutId } = await openCheckout();
      const res = await request(app)
        .post("/api/v1/payments")
        .set(bearer(user.accessToken))
        .send({ checkoutId });
      expect(res.status).toBe(400);
      await request(app)
        .post("/api/v1/payments")
        .set(bearer(user.accessToken))
        .set("Idempotency-Key", "bad key with spaces")
        .send({ checkoutId })
        .expect(400);
    });

    it("replays the first answer for a duplicate request", async () => {
      const { user, checkoutId } = await openCheckout();
      const key = randomUUID();
      const before = razorpay.calls.createOrder;
      const first = await start(user.accessToken, { checkoutId }, key).expect(200);
      const second = await start(user.accessToken, { checkoutId }, key).expect(200);

      expect(second.headers["idempotent-replayed"]).toBe("true");
      expect(first.headers["idempotent-replayed"]).toBeUndefined();
      expect(second.body).toEqual(first.body);
      expect(razorpay.calls.createOrder - before).toBe(1);
    });

    it("refuses the same key with a different request", async () => {
      const a = await openCheckout();
      const b = await openCheckout();
      const key = randomUUID();
      await start(a.user.accessToken, { checkoutId: a.checkoutId }, key).expect(200);
      const res = await start(
        a.user.accessToken,
        { checkoutId: a.checkoutId, method: "CARD" },
        key,
      );
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

      // keys belong to one user: someone else may use the same one
      await start(b.user.accessToken, { checkoutId: b.checkoutId }, key).expect(200);
    });

    it("runs concurrent requests with the same key once", async () => {
      const { user, checkoutId } = await openCheckout();
      const key = randomUUID();
      const before = razorpay.calls.createOrder;
      const results = await Promise.all(
        [1, 2, 3, 4].map(() => start(user.accessToken, { checkoutId }, key)),
      );
      const ok = results.filter((r) => r.status === 200);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      // the rest were told the first one is still running
      for (const r of results.filter((x) => x.status !== 200)) expect(r.status).toBe(409);
      expect(new Set(ok.map((r) => r.body.data.payment.id as string)).size).toBe(1);
      expect(razorpay.calls.createOrder - before).toBe(1);
      expect(await IdempotencyRecord.countDocuments({ key })).toBe(1);

      // once finished, a retry gets the stored answer
      const retry = await start(user.accessToken, { checkoutId }, key).expect(200);
      expect(retry.headers["idempotent-replayed"]).toBe("true");
    });

    it("frees the key after a provider failure, so the retry really runs", async () => {
      const { user, checkoutId } = await openCheckout();
      const key = randomUUID();
      razorpay.behaviour.createOrder = "timeout";
      await start(user.accessToken, { checkoutId }, key).expect(503);

      razorpay.behaviour.createOrder = "ok";
      const retry = await start(user.accessToken, { checkoutId }, key).expect(200);
      expect(retry.headers["idempotent-replayed"]).toBeUndefined();
      expect(retry.body.data.providerCheckout.provider).toBe("RAZORPAY");
    });

    it("makes POST /checkout safe to retry when a key is sent", async () => {
      const user = await createUserAndLogin(app, "CUSTOMER");
      const sku = uniqueSku("LAMP");
      const product = await createProductViaApi(
        app,
        seller.accessToken,
        physicalProduct(storeId, {
          variants: [{ sku, title: "Standard", pricePaise: 20_000, stock: 5 }],
        }),
      );
      await request(app)
        .post("/api/v1/cart/items")
        .set(bearer(user.accessToken))
        .send({ productId: product.id, sku, quantity: 1 })
        .expect(200);
      const key = randomUUID();
      const send = () =>
        request(app)
          .post("/api/v1/checkout")
          .set(bearer(user.accessToken))
          .set("Idempotency-Key", key)
          .send({ shippingAddress: ADDRESS });
      const first = await send().expect(201);
      const second = await send().expect(201);
      expect(second.headers["idempotent-replayed"]).toBe("true");
      expect(second.body.data.id).toBe(first.body.data.id);
      expect(await Checkout.countDocuments({ userId: user.userId })).toBe(1);
    });
  });

  // ---------- provider health ----------

  it("stops routing to a provider that keeps timing out, until it recovers", async () => {
    razorpay.behaviour.createOrder = "timeout";
    const one = await openCheckout();
    await start(one.user.accessToken, { checkoutId: one.checkoutId }).expect(503);
    await start(one.user.accessToken, { checkoutId: one.checkoutId }).expect(503);

    const list = await request(app)
      .get("/api/v1/payment-providers")
      .set(bearer(admin.accessToken))
      .expect(200);
    const rzp = (list.body.data as { provider: string; health: Record<string, unknown> }[]).find(
      (p) => p.provider === "RAZORPAY",
    );
    expect(rzp?.health).toMatchObject({ status: "DOWN", consecutiveFailures: 2 });
    expect(rzp).toMatchObject({ configured: true, mode: "TEST" });
    expect(JSON.stringify(list.body)).not.toContain("fake_key_secret");

    // no order was ever made, so the same payment may simply go to stripe
    const ok = await startOk(one.user.accessToken, { checkoutId: one.checkoutId });
    expect(ok.checkout.provider).toBe("STRIPE");
    expect((await Payment.findById(ok.paymentId))?.provider).toBe("STRIPE");

    // an admin closes the circuit once the outage is over
    razorpay.behaviour.createOrder = "ok";
    const reset = await request(app)
      .post("/api/v1/payment-providers/RAZORPAY/reset-health")
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(reset.body.data.health).toMatchObject({ status: "HEALTHY", consecutiveFailures: 0 });
    expect(await AuditLog.countDocuments({ action: "payment_provider.health_reset" })).toBe(1);
    const two = await openCheckout();
    expect(
      (await startOk(two.user.accessToken, { checkoutId: two.checkoutId })).checkout.provider,
    ).toBe("RAZORPAY");
  });

  it("a clear refusal does not count against the provider", async () => {
    razorpay.behaviour.createOrder = "reject";
    for (let i = 0; i < 3; i += 1) {
      const { user, checkoutId } = await openCheckout();
      await start(user.accessToken, { checkoutId }).expect(503);
    }
    const config = await PaymentProviderConfig.findOne({ provider: "RAZORPAY" });
    expect(config?.health.consecutiveFailures).toBe(0);
    expect(config?.health.openedUntil ?? null).toBeNull();
  });

  // ---------- gateway fallback ----------

  describe("switching provider after an uncertain outcome", () => {
    it("refuses while the old provider cannot say what happened", async () => {
      const { user, checkoutId } = await openCheckout();
      const { paymentId, orderId } = await startOk(user.accessToken, { checkoutId });
      // the customer tried; then razorpay stopped answering
      razorpay.pay(orderId);
      razorpay.behaviour.reads = "down";
      const before = stripe.calls.createOrder;

      const res = await switchProvider(user.accessToken, paymentId);
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/cannot confirm/);
      expect(stripe.calls.createOrder).toBe(before);
      const payment = await Payment.findById(paymentId);
      expect(payment).toMatchObject({ provider: "RAZORPAY", providerOrderId: orderId });
    });

    it("refuses while a try on the old order is still in flight", async () => {
      const { user, checkoutId } = await openCheckout();
      const { paymentId, orderId } = await startOk(user.accessToken, { checkoutId });
      razorpay.pay(orderId, { status: "CREATED" });
      const res = await switchProvider(user.accessToken, paymentId);
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/in progress/);
    });

    it("takes a payment that went through meanwhile instead of switching", async () => {
      const { user, checkoutId } = await openCheckout();
      const { paymentId, orderId } = await startOk(user.accessToken, { checkoutId });
      razorpay.pay(orderId);
      const res = await switchProvider(user.accessToken, paymentId);
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/just gone through/);
      expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
    });

    it("moves a failed payment to another provider once the old order is settled", async () => {
      const { user, checkoutId } = await openCheckout();
      const first = await startOk(user.accessToken, { checkoutId });
      razorpay.pay(first.orderId, { status: "FAILED" });

      const res = await switchProvider(user.accessToken, first.paymentId);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const next = res.body.data.providerCheckout as { provider: string; orderId: string };
      expect(next.provider).toBe("STRIPE");
      expect(res.body.data.payment).toMatchObject({ provider: "STRIPE", status: "PENDING" });

      const payment = await Payment.findById(first.paymentId);
      expect(payment?.providerOrders.map((o) => [o.provider, o.status])).toEqual([
        ["RAZORPAY", "ABANDONED"],
        ["STRIPE", "OPEN"],
      ]);
      expect(
        await OutboxEvent.countDocuments({
          type: "payment.provider_switched",
          aggregateId: first.paymentId,
        }),
      ).toBe(1);

      // the new order can be paid as usual
      stripe.pay(next.orderId);
      const done = await verify(user.accessToken, first.paymentId, {
        providerOrderId: next.orderId,
      });
      expect(done.body.data.status).toBe("CAPTURED");

      // admins see both orders and every try
      const view = await request(app)
        .get(`/api/v1/payments/${first.paymentId}`)
        .set(bearer(admin.accessToken))
        .expect(200);
      expect(view.body.data.providerOrders).toHaveLength(2);
      expect(
        (view.body.data.attempts as { provider: string; status: string }[]).map((a) => [
          a.provider,
          a.status,
        ]),
      ).toEqual([
        ["RAZORPAY", "FAILED"],
        ["STRIPE", "CAPTURED"],
      ]);
    });

    it("never captures money paid later on the abandoned order", async () => {
      const { user, checkoutId } = await openCheckout();
      const first = await startOk(user.accessToken, { checkoutId });
      razorpay.pay(first.orderId, { status: "FAILED" });
      await switchProvider(user.accessToken, first.paymentId).expect(200);

      // razorpay cannot close orders: the old window was still open
      const late = razorpay.pay(first.orderId);
      const captures = razorpay.calls.capture;
      const res = await reconcile(user.accessToken, first.paymentId).expect(200);
      expect(res.body.data).toMatchObject({ status: "PENDING", provider: "STRIPE" });
      expect(razorpay.calls.capture).toBe(captures);
      const attempt = await PaymentAttempt.findOne({ providerPaymentId: late.providerPaymentId });
      expect(attempt).toMatchObject({ status: "AUTHORIZED", notCapturedReason: "ORDER_ABANDONED" });

      // a late payment the provider captured by itself is flagged for a refund
      const auto = razorpay.pay(first.orderId, { status: "CAPTURED" });
      await reconcile(user.accessToken, first.paymentId).expect(200);
      const flagged = await PaymentAttempt.findOne({ providerPaymentId: auto.providerPaymentId });
      expect(flagged?.refundRequired).toBe(true);
      expect((await Payment.findById(first.paymentId))?.status).toBe("PENDING");
    });

    it("cancels the old stripe order when switching away from stripe", async () => {
      await patchProvider("RAZORPAY", { enabled: false }).expect(200);
      const { user, checkoutId } = await openCheckout();
      const first = await startOk(user.accessToken, { checkoutId });
      expect(first.checkout.provider).toBe("STRIPE");
      await patchProvider("RAZORPAY", { enabled: true }).expect(200);

      const cancels = stripe.calls.cancel;
      const res = await switchProvider(user.accessToken, first.paymentId);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data.providerCheckout.provider).toBe("RAZORPAY");
      expect(stripe.calls.cancel - cancels).toBe(1);
      expect(stripe.orders.get(first.orderId)?.status).toBe("CANCELLED");
      expect(() => stripe.pay(first.orderId)).toThrow(/cancelled/);
    });

    it("has nowhere to go when no other provider fits", async () => {
      const { user, checkoutId } = await openCheckout();
      const first = await startOk(user.accessToken, { checkoutId });
      await patchProvider("STRIPE", { enabled: false }).expect(200);
      const res = await switchProvider(user.accessToken, first.paymentId);
      expect(res.status).toBe(503);
      expect((await Payment.findById(first.paymentId))?.providerOrderId).toBe(first.orderId);
    });
  });

  // ---------- background recovery ----------

  it("finishes a capture whose answer was lost, in the background", async () => {
    const { user, checkoutId } = await openCheckout();
    const { paymentId, orderId } = await startOk(user.accessToken, { checkoutId });
    const paid = razorpay.pay(orderId);
    razorpay.behaviour.capture = "lost-reply";
    const res = await verify(user.accessToken, paymentId, paid);
    expect(res.body.data?.status ?? res.status).not.toBe("CAPTURED");
    expect((await Payment.findById(paymentId))?.status).toBe("AUTHORIZED");

    razorpay.behaviour.capture = "ok";
    const fixed = await reconcileStuckPayments(deps, new Date(Date.now() + 2 * 60_000));
    expect(fixed).toBeGreaterThanOrEqual(1);
    expect((await Payment.findById(paymentId))?.status).toBe("CAPTURED");
    expect((await Checkout.findById(checkoutId))?.status).toBe("PAID");
  });

  // ---------- admin ----------

  describe("provider admin", () => {
    it("only lets admins in", async () => {
      const customer = await createUserAndLogin(app, "CUSTOMER");
      await request(app)
        .get("/api/v1/payment-providers")
        .set(bearer(customer.accessToken))
        .expect(403);
      await request(app)
        .get("/api/v1/payment-providers")
        .set(bearer(seller.accessToken))
        .expect(403);
      await request(app).get("/api/v1/payment-providers").expect(401);
    });

    it("never promises what a provider cannot do", async () => {
      await patchProvider("RAZORPAY", { currencies: ["USD"] }).expect(400);
      await patchProvider("STRIPE", { methods: ["UPI"] }).expect(400);
      await patchProvider("STRIPE", {}).expect(400);
      await patchProvider("PAYPAL", { enabled: false }).expect(400);
      await patchProvider("STRIPE", { priority: -1 }).expect(400);

      const ok = await patchProvider("STRIPE", { priority: 1, countries: ["us", "US"] }).expect(
        200,
      );
      expect(ok.body.data).toMatchObject({ provider: "STRIPE", priority: 1, countries: ["US"] });
      expect(await AuditLog.countDocuments({ action: "payment_provider.updated" })).toBeGreaterThan(
        0,
      );
    });

    it("previews which provider a payment would get, and why not the others", async () => {
      const res = await request(app)
        .get("/api/v1/payment-providers/routing-preview")
        .query({ currency: "USD" })
        .set(bearer(admin.accessToken))
        .expect(200);
      expect(res.body.data).toEqual({
        chosen: "STRIPE",
        eligible: ["STRIPE"],
        skipped: [{ name: "RAZORPAY", reason: "CURRENCY" }],
      });
      await request(app)
        .get("/api/v1/payment-providers/routing-preview")
        .query({ currency: "EUR" })
        .set(bearer(admin.accessToken))
        .expect(400);
    });
  });
});
