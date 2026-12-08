import type { Express } from "express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { bearer, createUserAndLogin } from "./auth.js";
import {
  createProductViaApi,
  createSellerAndLogin,
  createStoreViaApi,
  digitalProduct,
  physicalProduct,
  uniqueSku,
} from "./marketplace.js";
import type { createFakeProvider } from "./payment-provider.js";
import { PDF_FILE } from "./storage.js";

export const ADDRESS = {
  name: "Asha Rao",
  phone: "+919876543210",
  line1: "12 Park Street",
  city: "Kolkata",
  state: "WB",
  postalCode: "700016",
  country: "IN",
};

type FakeProvider = ReturnType<typeof createFakeProvider>;

// one seller with one store, for tests that need paid orders
export const createShop = async (app: Express, name = "Asha Crafts") => {
  const seller = await createSellerAndLogin(app);
  const storeId = (await createStoreViaApi(app, seller.accessToken, name)).id;

  // taxRateBps: gst included in the price (0 = none)
  const lamp = async (stock = 5, currency: "INR" | "USD" = "INR", taxRateBps = 0) => {
    const sku = uniqueSku("LAMP");
    const product = await createProductViaApi(
      app,
      seller.accessToken,
      physicalProduct(storeId, {
        currency,
        taxRateBps,
        variants: [{ sku, title: "Standard", pricePaise: 20_000, stock }],
      }),
    );
    return { id: product.id, sku };
  };

  const ebook = async () => {
    const product = await createProductViaApi(
      app,
      seller.accessToken,
      digitalProduct(storeId, { taxRateBps: 1_800, downloadLimit: 3 }),
      false,
    );
    await request(app)
      .put(`/api/v1/products/${product.id}/file`)
      .set(bearer(seller.accessToken))
      .attach("file", PDF_FILE, "book.pdf");
    await request(app)
      .post(`/api/v1/products/${product.id}/publish`)
      .set(bearer(seller.accessToken));
    return product.id;
  };

  return { seller, storeId, lamp, ebook };
};

// a customer buys the given lines and pays with the fake provider.
// returns everything a refund or webhook test needs.
export const buyAndPay = async (
  app: Express,
  fake: FakeProvider,
  lines: { productId: string; sku?: string; quantity?: number; slotStart?: string }[],
  options: { pay?: boolean } = {},
) => {
  const user = await createUserAndLogin(app, "CUSTOMER");
  for (const line of lines) {
    const res = await request(app)
      .post("/api/v1/cart/items")
      .set(bearer(user.accessToken))
      .send({
        productId: line.productId,
        sku: line.sku,
        quantity: line.quantity ?? 1,
        slotStart: line.slotStart,
      });
    if (res.status !== 200) throw new Error(`add to cart failed: ${JSON.stringify(res.body)}`);
  }
  const checkout = await request(app)
    .post("/api/v1/checkout")
    .set(bearer(user.accessToken))
    .send({ shippingAddress: ADDRESS });
  if (checkout.status !== 201) throw new Error(`checkout failed: ${JSON.stringify(checkout.body)}`);
  const checkoutId = checkout.body.data.id as string;
  const orderId = checkout.body.data.orders[0].id as string;

  const started = await request(app)
    .post("/api/v1/payments")
    .set(bearer(user.accessToken))
    .set("Idempotency-Key", randomUUID())
    .send({ checkoutId });
  if (started.status !== 200) throw new Error(`start failed: ${JSON.stringify(started.body)}`);
  const paymentId = started.body.data.payment.id as string;
  const providerOrderId = started.body.data.providerCheckout.orderId as string;
  const total = started.body.data.payment.amountPaise as number;

  let providerPaymentId: string | null = null;
  if (options.pay !== false) {
    const paid = fake.pay(providerOrderId);
    providerPaymentId = paid.providerPaymentId;
    const verified = await request(app)
      .post(`/api/v1/payments/mine/${paymentId}/verify`)
      .set(bearer(user.accessToken))
      .send(fake.provider.name === "STRIPE" ? { providerOrderId } : paid);
    if (verified.body.data?.status !== "CAPTURED") {
      throw new Error(`payment not captured: ${JSON.stringify(verified.body)}`);
    }
  }
  return { user, checkoutId, orderId, paymentId, providerOrderId, providerPaymentId, total };
};
