import type { Express } from "express";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { Checkout } from "../../src/models/checkout.model.js";
import { Coupon } from "../../src/models/coupon.model.js";
import { Order } from "../../src/models/order.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { Product } from "../../src/models/product.model.js";
import { sweepExpiredCheckouts } from "../../src/services/checkout.service.js";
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
import { PDF_FILE } from "../helpers/storage.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

const ADDRESS = {
  name: "Asha Rao",
  phone: "+919876543210",
  line1: "12 Park Street",
  city: "Kolkata",
  state: "WB",
  postalCode: "700016",
  country: "in",
};

describe("checkout and orders (integration)", () => {
  // every expiry the app asks the queue for lands here
  const scheduled: { checkoutId: string; expiresAt: Date }[] = [];
  const { files } = buildAuthTestApp();
  const app: Express = createApp({
    config: testConfig({ AUTH_RATE_LIMIT_MAX: "10000", RATE_LIMIT_MAX: "10000" }),
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    scheduleCheckoutExpiry: (checkoutId, expiresAt) => {
      scheduled.push({ checkoutId, expiresAt });
      return Promise.resolve();
    },
  });

  // seller A sells a shirt (5% gst, 50.00 shipping) and a repair service;
  // seller B sells an ebook (18% gst)
  let sellerA: Awaited<ReturnType<typeof createSellerAndLogin>>;
  let sellerB: Awaited<ReturnType<typeof createSellerAndLogin>>;
  let storeA: { id: string };
  let shirtId: string;
  let shirtSku: string;
  let repairId: string;
  let ebookId: string;

  beforeAll(async () => {
    await connectTestDb();
    sellerA = await createSellerAndLogin(app);
    sellerB = await createSellerAndLogin(app);
    storeA = await createStoreViaApi(app, sellerA.accessToken, "Asha Crafts");
    const storeB = await createStoreViaApi(app, sellerB.accessToken, "Book Nook");

    const shirt = await createProductViaApi(
      app,
      sellerA.accessToken,
      physicalProduct(storeA.id, { taxRateBps: 500, shipping: { chargePaise: 5_000 } }),
    );
    shirtId = shirt.id;
    shirtSku = shirt.physical?.variants[1]?.sku ?? ""; // medium: 5 in stock, 1099.00
    repairId = (await createProductViaApi(app, sellerA.accessToken, serviceProduct(storeA.id))).id;

    const ebook = await createProductViaApi(
      app,
      sellerB.accessToken,
      digitalProduct(storeB.id, { taxRateBps: 1_800 }),
      false,
    );
    await request(app)
      .put(`/api/v1/products/${ebook.id}/file`)
      .set(bearer(sellerB.accessToken))
      .attach("file", PDF_FILE, "book.pdf");
    await request(app)
      .post(`/api/v1/products/${ebook.id}/publish`)
      .set(bearer(sellerB.accessToken));
    ebookId = ebook.id;
  });
  afterAll(dropTestDb);

  // ---------- helpers ----------

  const customer = () => createUserAndLogin(app, "CUSTOMER");
  const addToCart = async (token: string, body: Record<string, unknown>) => {
    const res = await request(app).post("/api/v1/cart/items").set(bearer(token)).send(body);
    if (res.status !== 200) throw new Error(`add to cart failed: ${JSON.stringify(res.body)}`);
  };
  const checkout = (token: string, body: Record<string, unknown> = { shippingAddress: ADDRESS }) =>
    request(app).post("/api/v1/checkout").set(bearer(token)).send(body);
  const variant = async (productId: string, sku: string) => {
    const product = await Product.findById(productId);
    const v = product?.physical?.variants.find((x) => x.sku === sku);
    return { onHand: v?.onHand, reserved: v?.reserved, available: v?.available };
  };
  // the n-th bookable slot two days from now
  const slot = async (productId: string, index = 0) => {
    const from = new Date(Date.now() + 2 * 86_400_000);
    const res = await request(app)
      .get(`/api/v1/products/${productId}/slots`)
      .query({ from: from.toISOString(), to: new Date(from.getTime() + 86_400_000).toISOString() });
    return res.body.data.slots[index] as { start: string; remaining: number };
  };
  const remaining = async (productId: string, start: string) => {
    const res = await request(app)
      .get(`/api/v1/products/${productId}/slots`)
      .query({ from: start, to: new Date(new Date(start).getTime() + 60_000).toISOString() });
    return res.body.data.slots[0].remaining as number;
  };
  // a fresh one-variant physical product with `stock` units
  const limitedProduct = async (stock: number) => {
    const sku = uniqueSku("LAMP");
    const product = await createProductViaApi(
      app,
      sellerA.accessToken,
      physicalProduct(storeA.id, {
        variants: [{ sku, title: "Standard", pricePaise: 20_000, stock }],
      }),
    );
    return { id: product.id, sku };
  };

  // ---------- preview ----------

  it("previews a multi-seller cart priced from the database, holding nothing", async () => {
    const user = await customer();
    await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku, quantity: 2 });
    await addToCart(user.accessToken, { productId: ebookId });
    const before = await variant(shirtId, shirtSku);

    const res = await request(app)
      .post("/api/v1/checkout/preview")
      .set(bearer(user.accessToken))
      .send({ couponCodes: [], totalPaise: 1, unitPricePaise: 1 });

    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.requiresShippingAddress).toBe(true);
    expect(data.orders).toHaveLength(2);
    expect(data.orders[0].storeName).toBe("Asha Crafts");
    expect(data.orders[0].items[0]).toMatchObject({
      quantity: 2,
      unitPricePaise: 109_900,
      lineTotalPaise: 219_800,
      taxRateBps: 500,
      taxPaise: 10_467,
      shippingPaise: 5_000,
    });
    expect(data.orders[1].items[0]).toMatchObject({ lineTotalPaise: 49_900, taxPaise: 7_612 });
    expect(data.totals).toEqual({
      itemsSubtotalPaise: 269_700,
      discountPaise: 0,
      shippingPaise: 5_000,
      taxPaise: 18_079,
      totalPaise: 274_700,
    });
    // the customer never sees the platform's cut
    expect(JSON.stringify(data)).not.toContain("commission");
    expect(await variant(shirtId, shirtSku)).toEqual(before);
  });

  it("refuses an empty cart and a cart with problems", async () => {
    const user = await customer();
    const empty = await request(app).post("/api/v1/checkout/preview").set(bearer(user.accessToken));
    expect(empty.status).toBe(400);

    const lamp = await limitedProduct(3);
    await addToCart(user.accessToken, { productId: lamp.id, sku: lamp.sku, quantity: 3 });
    await Product.updateOne(
      { _id: lamp.id, "physical.variants.sku": lamp.sku },
      { $set: { "physical.variants.$.available": 1, "physical.variants.$.onHand": 1 } },
    );
    const res = await checkout(user.accessToken);
    expect(res.status).toBe(409);
    expect(res.body.error.details[0].message).toMatch(/INSUFFICIENT_STOCK/);
  });

  // ---------- create ----------

  it("creates one checkout with one order per store and holds stock and slots", async () => {
    const user = await customer();
    const repairSlot = await slot(repairId, 0);
    await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku, quantity: 2 });
    await addToCart(user.accessToken, { productId: repairId, slotStart: repairSlot.start });
    await addToCart(user.accessToken, { productId: ebookId });
    const before = await variant(shirtId, shirtSku);

    const noAddress = await checkout(user.accessToken, {});
    expect(noAddress.status).toBe(400);

    const res = await checkout(user.accessToken);
    expect(res.status).toBe(201);
    const data = res.body.data;
    expect(data.status).toBe("PENDING_PAYMENT");
    expect(data.orders).toHaveLength(2);
    expect(data.orders[0].orderNumber).toMatch(/^PF-[0-9A-F]{10}$/);
    expect(data.orders[0].items).toHaveLength(2);
    expect(data.orders[0].shippingAddress.country).toBe("IN");
    // the ebook order needs no address
    expect(data.orders[1].shippingAddress).toBeNull();
    expect(data.totals.totalPaise).toBe(219_800 + 5_000 + 150_000 + 49_900);

    // 2 shirts moved from available to reserved, the slot is taken
    expect(await variant(shirtId, shirtSku)).toEqual({
      onHand: before.onHand,
      reserved: (before.reserved ?? 0) + 2,
      available: (before.available ?? 0) - 2,
    });
    expect(await remaining(repairId, repairSlot.start)).toBe(0);

    // expiry was handed to the queue, 15 minutes ahead
    const job = scheduled.find((s) => s.checkoutId === data.id);
    const minutes = ((job?.expiresAt.getTime() ?? 0) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);

    expect(
      await OutboxEvent.countDocuments({ aggregateId: data.id, type: "checkout.created" }),
    ).toBe(1);

    const current = await request(app)
      .get("/api/v1/checkout/current")
      .set(bearer(user.accessToken));
    expect(current.body.data.id).toBe(data.id);

    // clean up: give everything back for the next tests
    await request(app).post(`/api/v1/checkout/${data.id}/cancel`).set(bearer(user.accessToken));
  });

  it("snapshots commission for the seller and admin, and keeps orders private", async () => {
    const user = await customer();
    await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku, quantity: 2 });
    const created = await checkout(user.accessToken);
    const orderId = created.body.data.orders[0].id as string;

    // default commission: 10% of the taxable value 2093.33
    const sold = await request(app)
      .get(`/api/v1/orders/selling/${orderId}`)
      .set(bearer(sellerA.accessToken));
    expect(sold.status).toBe(200);
    expect(sold.body.data.items[0].commissionBps).toBe(1_000);
    expect(sold.body.data.totals).toMatchObject({
      totalPaise: 224_800,
      commissionPaise: 20_933,
    });
    // the platform holds the gst, so the seller's net leaves it out too
    const soldTotals = sold.body.data.totals as { taxPaise: number; sellerNetPaise: number };
    expect(soldTotals.sellerNetPaise).toBe(224_800 - 20_933 - soldTotals.taxPaise);

    // the buyer's own view has no commission, other people get 404
    const mine = await request(app)
      .get(`/api/v1/orders/mine/${orderId}`)
      .set(bearer(user.accessToken));
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.body.data)).not.toContain("commission");
    const stranger = await customer();
    expect(
      (await request(app).get(`/api/v1/orders/mine/${orderId}`).set(bearer(stranger.accessToken)))
        .status,
    ).toBe(404);
    expect(
      (await request(app).get(`/api/v1/orders/selling/${orderId}`).set(bearer(sellerB.accessToken)))
        .status,
    ).toBe(404);
    expect(
      (await request(app).get(`/api/v1/orders/${orderId}`).set(bearer(user.accessToken))).status,
    ).toBe(403);

    const admin = await createUserAndLogin(app, "ADMIN");
    const all = await request(app)
      .get("/api/v1/orders")
      .query({ customerId: user.userId })
      .set(bearer(admin.accessToken));
    expect(all.body.data.map((o: { id: string }) => o.id)).toEqual([orderId]);

    // the money snapshot cannot be changed through the model
    await Order.updateOne({ _id: orderId }, { $set: { totals: { totalPaise: 1 } } });
    expect((await Order.findById(orderId))?.totals.totalPaise).toBe(224_800);

    await request(app)
      .post(`/api/v1/checkout/${created.body.data.id as string}/cancel`)
      .set(bearer(user.accessToken));
  });

  // ---------- cancel, replace, expire ----------

  it("cancelling gives everything back exactly once", async () => {
    const user = await customer();
    const repairSlot = await slot(repairId, 1);
    const before = await variant(shirtId, shirtSku);
    await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku, quantity: 1 });
    await addToCart(user.accessToken, { productId: repairId, slotStart: repairSlot.start });
    const created = await checkout(user.accessToken);
    const id = created.body.data.id as string;

    const cancelled = await request(app)
      .post(`/api/v1/checkout/${id}/cancel`)
      .set(bearer(user.accessToken));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
    expect(cancelled.body.data.orders[0].status).toBe("CANCELLED");
    expect(await variant(shirtId, shirtSku)).toEqual(before);
    expect(await remaining(repairId, repairSlot.start)).toBe(1);

    const again = await request(app)
      .post(`/api/v1/checkout/${id}/cancel`)
      .set(bearer(user.accessToken));
    expect(again.status).toBe(409);
    expect(await variant(shirtId, shirtSku)).toEqual(before);

    const stranger = await customer();
    expect(
      (await request(app).post(`/api/v1/checkout/${id}/cancel`).set(bearer(stranger.accessToken)))
        .status,
    ).toBe(404);
  });

  it("starting a new checkout replaces the open one instead of holding stock twice", async () => {
    const user = await customer();
    const before = await variant(shirtId, shirtSku);
    await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku, quantity: 2 });
    const first = await checkout(user.accessToken);
    const second = await checkout(user.accessToken);
    expect(second.status).toBe(201);

    expect((await Checkout.findById(first.body.data.id))?.status).toBe("CANCELLED");
    expect(await Checkout.countDocuments({ userId: user.userId, status: "PENDING_PAYMENT" })).toBe(
      1,
    );
    expect((await variant(shirtId, shirtSku)).reserved).toBe((before.reserved ?? 0) + 2);

    await request(app)
      .post(`/api/v1/checkout/${second.body.data.id as string}/cancel`)
      .set(bearer(user.accessToken));
  });

  it("expires unpaid checkouts once, even when the sweep runs twice", async () => {
    const user = await customer();
    const before = await variant(shirtId, shirtSku);
    await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku, quantity: 1 });
    const created = await checkout(user.accessToken);
    const id = created.body.data.id as string;

    // not due yet: nothing happens
    expect(await sweepExpiredCheckouts()).toBe(0);

    const later = new Date(Date.now() + 16 * 60_000);
    expect(await sweepExpiredCheckouts(later)).toBeGreaterThanOrEqual(1);
    expect(await sweepExpiredCheckouts(later)).toBe(0);

    const read = await request(app).get(`/api/v1/checkout/${id}`).set(bearer(user.accessToken));
    expect(read.body.data.status).toBe("EXPIRED");
    expect(read.body.data.orders[0].status).toBe("EXPIRED");
    expect(await variant(shirtId, shirtSku)).toEqual(before);
    expect(await OutboxEvent.countDocuments({ aggregateId: id, type: "checkout.expired" })).toBe(1);
  });

  it("never shows a checkout as open after its time, even if the job did not run", async () => {
    const user = await customer();
    const before = await variant(shirtId, shirtSku);
    await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku, quantity: 1 });
    const created = await checkout(user.accessToken);
    await Checkout.updateOne(
      { _id: created.body.data.id },
      { $set: { expiresAt: new Date(Date.now() - 1_000) } },
    );

    const current = await request(app)
      .get("/api/v1/checkout/current")
      .set(bearer(user.accessToken));
    expect(current.body.data).toBeNull();
    expect(await variant(shirtId, shirtSku)).toEqual(before);
  });

  // ---------- races ----------

  it("sells the last unit to exactly one of two customers checking out at once", async () => {
    const lamp = await limitedProduct(1);
    const buyers = await Promise.all([customer(), customer()]);
    for (const buyer of buyers) {
      await addToCart(buyer.accessToken, { productId: lamp.id, sku: lamp.sku });
    }

    const results = await Promise.all(buyers.map((buyer) => checkout(buyer.accessToken)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    // the loser is stopped either by the atomic stock update ("sold out") or, when
    // its transaction is retried after the write conflict, by re-pricing the cart
    expect(JSON.stringify(results.find((r) => r.status === 409)?.body.error)).toMatch(
      /sold out|INSUFFICIENT_STOCK/,
    );
    expect(await variant(lamp.id, lamp.sku)).toEqual({ onHand: 1, reserved: 1, available: 0 });
  });

  it("books the last place of a slot for exactly one customer", async () => {
    const repairSlot = await slot(repairId, 2);
    const buyers = await Promise.all([customer(), customer(), customer()]);
    for (const buyer of buyers) {
      await addToCart(buyer.accessToken, { productId: repairId, slotStart: repairSlot.start });
    }
    const results = await Promise.all(buyers.map((buyer) => checkout(buyer.accessToken, {})));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    for (const loser of results.filter((r) => r.status === 409)) {
      expect(JSON.stringify(loser.body.error)).toMatch(/just booked|SLOT_UNAVAILABLE/);
    }
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await remaining(repairId, repairSlot.start)).toBe(0);

    // a full slot cannot be added to a cart any more
    const late = await customer();
    const res = await request(app)
      .post("/api/v1/cart/items")
      .set(bearer(late.accessToken))
      .send({ productId: repairId, slotStart: repairSlot.start });
    expect(res.status).toBe(409);
  });

  // ---------- coupons ----------

  describe("coupons", () => {
    const createCoupon = (token: string, body: Record<string, unknown>) =>
      request(app).post("/api/v1/coupons").set(bearer(token)).send(body);
    let codeCounter = 0;
    const code = () => {
      codeCounter += 1;
      return `SAVE${String(Date.now()).slice(-6)}${String(codeCounter)}`;
    };

    it("applies a capped percent coupon to its own store only", async () => {
      const saveCode = code();
      const created = await createCoupon(sellerA.accessToken, {
        storeId: storeA.id,
        code: saveCode.toLowerCase(),
        kind: "PERCENT",
        percentBps: 1_000,
        maxDiscountPaise: 5_000,
      });
      expect(created.status).toBe(201);
      expect(created.body.data.code).toBe(saveCode);

      const user = await customer();
      await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku, quantity: 2 });
      await addToCart(user.accessToken, { productId: ebookId });
      const preview = await request(app)
        .post("/api/v1/checkout/preview")
        .set(bearer(user.accessToken))
        .send({ couponCodes: [saveCode] });
      expect(preview.status).toBe(200);
      // 10% of 2198.00 is 219.80, capped at 50.00. the ebook store is not discounted.
      expect(preview.body.data.orders[0].coupon).toEqual({ code: saveCode, discountPaise: 5_000 });
      expect(preview.body.data.orders[1].coupon).toBeNull();
      expect(preview.body.data.totals.totalPaise).toBe(274_700 - 5_000);

      const done = await checkout(user.accessToken, {
        couponCodes: [saveCode],
        shippingAddress: ADDRESS,
      });
      expect(done.status).toBe(201);
      expect((await Coupon.findOne({ code: saveCode }))?.used).toBe(1);
      await request(app)
        .post(`/api/v1/checkout/${done.body.data.id as string}/cancel`)
        .set(bearer(user.accessToken));
      expect((await Coupon.findOne({ code: saveCode }))?.used).toBe(0);
    });

    it("rejects unknown codes, codes for other stores and unmet minimums", async () => {
      const user = await customer();
      await addToCart(user.accessToken, { productId: ebookId });
      const preview = (codes: string[]) =>
        request(app)
          .post("/api/v1/checkout/preview")
          .set(bearer(user.accessToken))
          .send({ couponCodes: codes });

      expect((await preview(["NOPE123"])).status).toBe(400);

      const storeACode = code();
      await createCoupon(sellerA.accessToken, {
        storeId: storeA.id,
        code: storeACode,
        kind: "FLAT",
        amountPaise: 1_000,
      });
      const other = await preview([storeACode]);
      expect(other.status).toBe(400);
      expect(other.body.error.message).toMatch(/not in your cart/);

      const ebookStore = (await Product.findById(ebookId))?.storeId.toString() ?? "";
      const minCode = code();
      await createCoupon(sellerB.accessToken, {
        storeId: ebookStore,
        code: minCode,
        kind: "FLAT",
        amountPaise: 1_000,
        minOrderPaise: 100_000,
      });
      expect((await preview([minCode])).status).toBe(400);
    });

    it("never lets more customers use a coupon than its limit, even at once", async () => {
      const limited = code();
      await createCoupon(sellerA.accessToken, {
        storeId: storeA.id,
        code: limited,
        kind: "FLAT",
        amountPaise: 1_000,
        usageLimit: 1,
      });
      const buyers = await Promise.all([customer(), customer(), customer()]);
      for (const buyer of buyers) {
        await addToCart(buyer.accessToken, { productId: shirtId, sku: shirtSku });
      }
      const results = await Promise.all(
        buyers.map((buyer) =>
          checkout(buyer.accessToken, { couponCodes: [limited], shippingAddress: ADDRESS }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      for (const loser of results.filter((r) => r.status !== 201)) {
        expect(loser.body.error.message).toMatch(/fully used/);
      }
      expect((await Coupon.findOne({ code: limited }))?.used).toBe(1);

      // the seller can switch it off
      const coupon = await Coupon.findOne({ code: limited });
      const off = await request(app)
        .patch(`/api/v1/coupons/${coupon?._id.toString() ?? ""}`)
        .set(bearer(sellerA.accessToken))
        .send({ active: false });
      expect(off.body.data.active).toBe(false);

      const winnerIndex = results.findIndex((r) => r.status === 201);
      await request(app)
        .post(`/api/v1/checkout/${results[winnerIndex]?.body.data.id as string}/cancel`)
        .set(bearer(buyers[winnerIndex]?.accessToken ?? ""));
    });

    it("keeps coupons private to their seller and codes unique", async () => {
      const taken = code();
      const first = await createCoupon(sellerA.accessToken, {
        storeId: storeA.id,
        code: taken,
        kind: "FLAT",
        amountPaise: 500,
      });
      expect(
        (
          await createCoupon(sellerA.accessToken, {
            storeId: storeA.id,
            code: taken,
            kind: "FLAT",
            amountPaise: 500,
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .patch(`/api/v1/coupons/${first.body.data.id as string}`)
            .set(bearer(sellerB.accessToken))
            .send({ active: false })
        ).status,
      ).toBe(404);
      // another seller's store
      expect(
        (
          await createCoupon(sellerB.accessToken, {
            storeId: storeA.id,
            code: code(),
            kind: "FLAT",
            amountPaise: 500,
          })
        ).status,
      ).toBe(404);
      const customerUser = await customer();
      expect((await createCoupon(customerUser.accessToken, {})).status).toBe(403);
    });
  });

  // ---------- commission rules ----------

  describe("commission rules", () => {
    it("uses the most specific rule and never changes existing orders", async () => {
      const admin = await createUserAndLogin(app, "ADMIN");
      const rule = (body: Record<string, unknown>) =>
        request(app).post("/api/v1/commissions").set(bearer(admin.accessToken)).send(body);

      expect((await rule({ scope: "CATEGORY", category: "fashion", rateBps: 1_500 })).status).toBe(
        201,
      );
      const sellerRule = await rule({ scope: "SELLER", sellerId: sellerA.sellerId, rateBps: 500 });
      expect(sellerRule.status).toBe(201);
      // one active rule per target
      expect(
        (await rule({ scope: "SELLER", sellerId: sellerA.sellerId, rateBps: 700 })).status,
      ).toBe(409);
      expect(
        (
          await rule({
            scope: "SELLER",
            sellerId: new mongoose.Types.ObjectId().toString(),
            rateBps: 1,
          })
        ).status,
      ).toBe(404);

      const user = await customer();
      await addToCart(user.accessToken, { productId: shirtId, sku: shirtSku });
      const created = await checkout(user.accessToken);
      const orderId = created.body.data.orders[0].id as string;
      const order = await Order.findById(orderId);
      expect(order?.items[0]?.commissionBps).toBe(500);

      // changing the rule later does not touch the order
      const changed = await request(app)
        .patch(`/api/v1/commissions/${sellerRule.body.data.id as string}`)
        .set(bearer(admin.accessToken))
        .send({ rateBps: 2_000 });
      expect(changed.status).toBe(200);
      expect((await Order.findById(orderId))?.items[0]?.commissionBps).toBe(500);

      // turn the seller rule off: the category rule applies to the next checkout
      await request(app)
        .patch(`/api/v1/commissions/${sellerRule.body.data.id as string}`)
        .set(bearer(admin.accessToken))
        .send({ active: false });
      const next = await checkout(user.accessToken);
      expect((await Order.findById(next.body.data.orders[0].id))?.items[0]?.commissionBps).toBe(
        1_500,
      );
      await request(app)
        .post(`/api/v1/checkout/${next.body.data.id as string}/cancel`)
        .set(bearer(user.accessToken));

      // only admins manage commissions
      expect(
        (await request(app).get("/api/v1/commissions").set(bearer(sellerA.accessToken))).status,
      ).toBe(403);
      const list = await request(app).get("/api/v1/commissions").set(bearer(admin.accessToken));
      expect(list.body.meta.total).toBeGreaterThanOrEqual(2);
    });
  });

  it("validates the gst rate on products", async () => {
    const res = await request(app)
      .post("/api/v1/products")
      .set(bearer(sellerA.accessToken))
      .send(physicalProduct(storeA.id, { taxRateBps: 4_500 }));
    expect(res.status).toBe(400);
  });

  it("keeps admins out of checkout", async () => {
    const admin = await createUserAndLogin(app, "ADMIN");
    expect(
      (await request(app).post("/api/v1/checkout/preview").set(bearer(admin.accessToken))).status,
    ).toBe(403);
  });
});
