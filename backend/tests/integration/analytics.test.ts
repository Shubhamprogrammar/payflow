import type { Express } from "express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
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

interface Period {
  period: string;
  orders: number;
  grossSalesPaise: number;
  refundedPaise: number;
}

describe("analytics (integration)", () => {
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

  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;
  let shopA: Awaited<ReturnType<typeof createShop>>;
  let shopB: Awaited<ReturnType<typeof createShop>>;

  // seller A: two lamp orders (₹200 each, 10% commission, no gst), the first
  // fully refunded; the second paid after a declined card. seller B: one order.
  beforeAll(async () => {
    await connectTestDb();
    admin = await createUserAndLogin(app, "ADMIN");
    shopA = await createShop(app, `Lamps ${randomUUID().slice(0, 6)}`);
    shopB = await createShop(app, `Books ${randomUUID().slice(0, 6)}`);
    const lampA = await shopA.lamp(10);
    const lampB = await shopB.lamp(10);

    const first = await buyAndPay(app, fake, [{ productId: lampA.id, sku: lampA.sku }]);
    await request(app)
      .post("/api/v1/refunds/issue")
      .set(bearer(admin.accessToken))
      .set("Idempotency-Key", randomUUID())
      .send({ orderId: first.orderId, reason: "CHANGED_MIND" })
      .expect(201);

    const second = await buyAndPay(app, fake, [{ productId: lampA.id, sku: lampA.sku }], {
      pay: false,
    });
    fake.pay(second.providerOrderId, { status: "FAILED" });
    await request(app)
      .post(`/api/v1/payments/mine/${second.paymentId}/reconcile`)
      .set(bearer(second.user.accessToken))
      .expect(200);
    await request(app)
      .post(`/api/v1/payments/mine/${second.paymentId}/verify`)
      .set(bearer(second.user.accessToken))
      .send(fake.pay(second.providerOrderId))
      .expect(200);

    await buyAndPay(app, fake, [{ productId: lampB.id, sku: lampB.sku }]);
  });
  afterAll(dropTestDb);

  const get = (path: string, token: string) =>
    request(app).get(`/api/v1/analytics${path}`).set(bearer(token));

  it("gives a seller their own sales, refunds, earnings and best sellers", async () => {
    const res = await get("/seller", shopA.seller.accessToken).expect(200);
    const data = res.body.data;
    expect(data.summary).toEqual({
      orders: 2,
      grossSalesPaise: 40_000,
      refunds: 1,
      refundedPaise: 20_000,
      netSalesPaise: 20_000,
      // 2 x 2000 commission, 2000 given back with the refund
      commissionPaise: 2_000,
      taxPaise: 0,
      // 2 x 18000 net, 18000 taken back with the refund
      sellerEarningsPaise: 18_000,
      averageOrderPaise: 20_000,
      refundRateBps: 5_000,
    });
    expect(data.topProducts).toEqual([
      expect.objectContaining({
        title: "Handmade Cotton Shirt",
        quantity: 2,
        revenuePaise: 40_000,
      }),
    ]);
    expect(data.window).toMatchObject({
      interval: "day",
      currency: "INR",
      timezone: "Asia/Kolkata",
    });

    // a 30-day daily series with no gaps, everything on today
    const series = data.series as Period[];
    expect(series.length).toBeGreaterThanOrEqual(30);
    expect(series.reduce((s, p) => s + p.orders, 0)).toBe(2);
    const today = series.at(-1);
    expect(today).toMatchObject({ orders: 2, grossSalesPaise: 40_000, refundedPaise: 20_000 });
    expect(series[0]).toMatchObject({ orders: 0, grossSalesPaise: 0 });

    // seller B sees only their own order
    const b = await get("/seller", shopB.seller.accessToken).expect(200);
    expect(b.body.data.summary).toMatchObject({ orders: 1, grossSalesPaise: 20_000, refunds: 0 });
  });

  it("gives admins the platform: gmv, take, payment success by provider, top sellers", async () => {
    const res = await get("/platform?interval=week", admin.accessToken).expect(200);
    const data = res.body.data;
    expect(data.summary).toMatchObject({
      orders: 3,
      grossSalesPaise: 60_000,
      refundedPaise: 20_000,
      netSalesPaise: 40_000,
      commissionPaise: 4_000,
    });
    // 3 captured, 1 declined
    expect(data.payments).toMatchObject({
      attempts: 4,
      captured: 3,
      failed: 1,
      successRateBps: 7_500,
    });
    expect(data.payments.byProvider).toEqual([
      expect.objectContaining({ provider: "RAZORPAY", attempts: 4, successRateBps: 7_500 }),
    ]);
    expect(data.payments.byMethod).toEqual([{ method: "card", captured: 3 }]);
    expect(data.topSellers.map((s: { sellerId: string }) => s.sellerId)).toEqual([
      shopA.seller.sellerId,
      shopB.seller.sellerId,
    ]);
    // the three buyers (sellers here are made approved directly, so none are "new")
    expect(data.growth).toEqual({ newCustomers: 3, newSellers: 0 });
    // weekly buckets start on a monday
    for (const p of data.series as Period[]) {
      expect(new Date(`${p.period}T00:00:00Z`).getUTCDay()).toBe(1);
    }
  });

  it("counts a seller's bookings by status", async () => {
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
    const [one] = (
      await request(app).get("/api/v1/bookings/mine").set(bearer(paid.user.accessToken))
    ).body.data as { id: string }[];
    await request(app)
      .post(`/api/v1/bookings/mine/${one?.id ?? ""}/cancel`)
      .set(bearer(paid.user.accessToken))
      .expect(200);

    // the slots are days ahead: ask for a window that covers them
    const to = new Date(Date.now() + 10 * DAY).toISOString();
    const res = await get(`/seller?to=${to}`, shop.seller.accessToken).expect(200);
    expect(res.body.data.bookings).toEqual({
      upcoming: 1,
      completed: 0,
      cancelled: 1,
      noShow: 0,
      cancellationRateBps: 5_000,
      noShowRateBps: 0,
    });
  });

  it("validates the window and keeps each report to its audience", async () => {
    const now = Date.now();
    const seller = shopA.seller.accessToken;
    await get(
      `/seller?from=${new Date(now).toISOString()}&to=${new Date(now - DAY).toISOString()}`,
      seller,
    ).expect(400);
    await get(`/seller?from=${new Date(now - 400 * DAY).toISOString()}`, seller).expect(400);
    await get("/seller?interval=year", seller).expect(400);
    await get("/seller?currency=XYZ", seller).expect(400);

    const customer = await createUserAndLogin(app, "CUSTOMER");
    await get("/seller", customer.accessToken).expect(403);
    await get("/platform", seller).expect(403);
    await request(app).get("/api/v1/analytics/platform").expect(401);
    // an admin has no seller profile
    await get("/seller", admin.accessToken).expect(403);
  });
});
