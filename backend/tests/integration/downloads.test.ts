import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { DownloadGrant } from "../../src/models/download-grant.model.js";
import { Order } from "../../src/models/order.model.js";
import { bearer, buildAuthTestApp, connectTestDb, dropTestDb } from "../helpers/auth.js";
import { createProductViaApi, digitalProduct } from "../helpers/marketplace.js";
import { buyAndPay, createShop } from "../helpers/paid-order.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
import { PDF_FILE } from "../helpers/storage.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

const DAY = 86_400_000;

describe("digital access period (integration)", () => {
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

  beforeAll(connectTestDb);
  afterAll(dropTestDb);

  const ebook = async (accessDays: number | null) => {
    const shop = await createShop(app, `Books ${accessDays ?? "forever"}`);
    const product = await createProductViaApi(
      app,
      shop.seller.accessToken,
      digitalProduct(shop.storeId, { accessDays }),
      false,
    );
    await request(app)
      .put(`/api/v1/products/${product.id}/file`)
      .set(bearer(shop.seller.accessToken))
      .attach("file", PDF_FILE, "book.pdf")
      .expect(200);
    await request(app)
      .post(`/api/v1/products/${product.id}/publish`)
      .set(bearer(shop.seller.accessToken))
      .expect(200);
    const paid = await buyAndPay(app, fake, [{ productId: product.id }]);
    const order = await Order.findById(paid.orderId).lean();
    const itemId = order?.items[0]?._id.toString() ?? "";
    const download = () =>
      request(app)
        .get(`/api/v1/orders/mine/${paid.orderId}/items/${itemId}/download`)
        .set(bearer(paid.user.accessToken));
    return { itemId, download };
  };

  it("stops download links once the product's access days have passed", async () => {
    const { itemId, download } = await ebook(7);
    const grant = await DownloadGrant.findOne({ orderItemId: itemId }).lean();
    const days = ((grant?.expiresAt?.getTime() ?? 0) - (grant?.createdAt.getTime() ?? 0)) / DAY;
    expect(Math.round(days)).toBe(7);
    await download().expect(200);

    // eight days later (expiresAt is immutable in the app, so the test uses the driver)
    await DownloadGrant.collection.updateOne(
      { orderItemId: grant?.orderItemId },
      { $set: { expiresAt: new Date(Date.now() - DAY) } },
    );
    const expired = await download().expect(409);
    expect(expired.body.error.message).toBe("Download access for this item has expired");
    // an expired link does not use up a download
    expect((await DownloadGrant.findOne({ orderItemId: itemId }).lean())?.downloadsUsed).toBe(1);
  });

  it("has no time limit when the product sets none", async () => {
    const { itemId, download } = await ebook(null);
    expect((await DownloadGrant.findOne({ orderItemId: itemId }).lean())?.expiresAt).toBeNull();
    await download().expect(200);
  });
});
