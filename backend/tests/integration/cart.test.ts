import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cart } from "../../src/models/cart.model.js";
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
} from "../helpers/marketplace.js";
import { PDF_FILE } from "../helpers/storage.js";

describe("cart (integration)", () => {
  const { app } = buildAuthTestApp();

  // one seller with one product of each type, shared by the tests below
  let seller: Awaited<ReturnType<typeof createSellerAndLogin>>;
  let shirt: Awaited<ReturnType<typeof createProductViaApi>>;
  let ebookId: string;
  let repairId: string;
  let shirtSku: string;

  beforeAll(async () => {
    await connectTestDb();
    seller = await createSellerAndLogin(app);
    const store = await createStoreViaApi(app, seller.accessToken);
    shirt = await createProductViaApi(app, seller.accessToken, physicalProduct(store.id));
    shirtSku = shirt.physical?.variants[1]?.sku ?? ""; // medium: 5 in stock, 1099.00

    const ebook = await createProductViaApi(
      app,
      seller.accessToken,
      digitalProduct(store.id),
      false,
    );
    await request(app)
      .put(`/api/v1/products/${ebook.id}/file`)
      .set(bearer(seller.accessToken))
      .attach("file", PDF_FILE, "book.pdf");
    await request(app).post(`/api/v1/products/${ebook.id}/publish`).set(bearer(seller.accessToken));
    ebookId = ebook.id;

    repairId = (await createProductViaApi(app, seller.accessToken, serviceProduct(store.id))).id;
  });
  afterAll(dropTestDb);

  const customer = () => createUserAndLogin(app, "CUSTOMER");
  const add = (token: string, body: Record<string, unknown>) =>
    request(app).post("/api/v1/cart/items").set(bearer(token)).send(body);

  // the first bookable slot from the public slots endpoint
  const firstSlot = async () => {
    const from = new Date(Date.now() + 2 * 86_400_000);
    const res = await request(app)
      .get(`/api/v1/products/${repairId}/slots`)
      .query({ from: from.toISOString(), to: new Date(from.getTime() + 86_400_000).toISOString() });
    return res.body.data.slots[0].start as string;
  };

  it("starts empty", async () => {
    const user = await customer();
    const res = await request(app).get("/api/v1/cart").set(bearer(user.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      currency: null,
      items: [],
      itemCount: 0,
      subtotalPaise: 0,
      hasIssues: false,
    });
  });

  it("adds one product of each type and prices the cart on the server", async () => {
    const user = await customer();
    await add(user.accessToken, { productId: shirt.id, sku: shirtSku, quantity: 2 });
    await add(user.accessToken, { productId: ebookId, quantity: 3 }); // quantity forced to 1
    const slot = await firstSlot();
    const res = await add(user.accessToken, { productId: repairId, slotStart: slot });

    expect(res.status).toBe(200);
    expect(res.body.data.currency).toBe("INR");
    expect(res.body.data.items.map((i: { lineTotalPaise: number }) => i.lineTotalPaise)).toEqual([
      219_800, 49_900, 150_000,
    ]);
    expect(res.body.data.items[1].quantity).toBe(1);
    expect(res.body.data.items[2].slotStart).toBe(new Date(slot).toISOString());
    expect(res.body.data.subtotalPaise).toBe(419_700);
    expect(res.body.data.itemCount).toBe(4);
  });

  it("ignores any price the client sends", async () => {
    const user = await customer();
    const res = await add(user.accessToken, {
      productId: shirt.id,
      sku: shirtSku,
      quantity: 1,
      pricePaise: 1,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.items[0].unitPricePaise).toBe(109_900);
  });

  it("merges the same variant and enforces stock and per-line limits", async () => {
    const user = await customer();
    await add(user.accessToken, { productId: shirt.id, sku: shirtSku, quantity: 2 });
    const merged = await add(user.accessToken, { productId: shirt.id, sku: shirtSku, quantity: 2 });
    expect(merged.body.data.items).toHaveLength(1);
    expect(merged.body.data.items[0].quantity).toBe(4);

    // only 5 medium shirts exist
    const over = await add(user.accessToken, { productId: shirt.id, sku: shirtSku, quantity: 2 });
    expect(over.status).toBe(409);
    expect(over.body.error.message).toMatch(/Only 5 left/);

    const tooMany = await add(user.accessToken, {
      productId: shirt.id,
      sku: shirtSku,
      quantity: 11,
    });
    expect(tooMany.status).toBe(400);
  });

  it("refuses duplicates of downloads and bookings, and slots that do not exist", async () => {
    const user = await customer();
    await add(user.accessToken, { productId: ebookId });
    expect((await add(user.accessToken, { productId: ebookId })).status).toBe(409);

    const slot = await firstSlot();
    await add(user.accessToken, { productId: repairId, slotStart: slot });
    expect((await add(user.accessToken, { productId: repairId, slotStart: slot })).status).toBe(
      409,
    );

    const offGrid = new Date(new Date(slot).getTime() + 7 * 60_000).toISOString();
    expect((await add(user.accessToken, { productId: repairId, slotStart: offGrid })).status).toBe(
      409,
    );
    expect((await add(user.accessToken, { productId: repairId })).status).toBe(400);
    expect((await add(user.accessToken, { productId: shirt.id })).status).toBe(400); // no sku
  });

  it("does not let a seller buy from their own store, but lets them buy elsewhere", async () => {
    const own = await add(seller.accessToken, { productId: ebookId });
    expect(own.status).toBe(403);

    const otherSeller = await createSellerAndLogin(app);
    const res = await add(otherSeller.accessToken, { productId: ebookId });
    expect(res.status).toBe(200);
  });

  it("keeps admins out of the cart", async () => {
    const admin = await createUserAndLogin(app, "ADMIN");
    expect((await request(app).get("/api/v1/cart").set(bearer(admin.accessToken))).status).toBe(
      403,
    );
  });

  it("refuses a second currency in the same cart", async () => {
    const user = await customer();
    const store = await createStoreViaApi(app, seller.accessToken);
    const usd = await createProductViaApi(
      app,
      seller.accessToken,
      physicalProduct(store.id, { currency: "USD" }),
    );
    await add(user.accessToken, { productId: shirt.id, sku: shirtSku });
    const res = await add(user.accessToken, {
      productId: usd.id,
      sku: usd.physical?.variants[0]?.sku,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/INR/);
  });

  it("shows price changes and unavailable items when the cart is read again", async () => {
    const user = await customer();
    const store = await createStoreViaApi(app, seller.accessToken);
    const lamp = await createProductViaApi(app, seller.accessToken, physicalProduct(store.id));
    const lampSku = lamp.physical?.variants[0]?.sku ?? "";
    await add(user.accessToken, { productId: lamp.id, sku: lampSku, quantity: 1 });
    await add(user.accessToken, { productId: ebookId });

    // the seller raises the price
    await request(app)
      .patch(`/api/v1/products/${lamp.id}/variants/${lampSku}`)
      .set(bearer(seller.accessToken))
      .send({ pricePaise: 120_000 });
    let cart = await request(app).get("/api/v1/cart").set(bearer(user.accessToken));
    expect(cart.body.data.items[0].unitPricePaise).toBe(120_000);
    expect(cart.body.data.subtotalPaise).toBe(169_900);

    // the seller takes it off sale: the line stays, flagged, and is not charged
    await request(app)
      .post(`/api/v1/products/${lamp.id}/unpublish`)
      .set(bearer(seller.accessToken));
    cart = await request(app).get("/api/v1/cart").set(bearer(user.accessToken));
    expect(cart.body.data.items[0].issue).toBe("UNAVAILABLE");
    expect(cart.body.data.subtotalPaise).toBe(49_900);
    expect(cart.body.data.hasIssues).toBe(true);
  });

  it("updates quantities, removes items and clears the cart", async () => {
    const user = await customer();
    const added = await add(user.accessToken, { productId: shirt.id, sku: shirtSku, quantity: 1 });
    await add(user.accessToken, { productId: ebookId });
    const shirtLine = added.body.data.items[0].id as string;
    const ebookLine = (await request(app).get("/api/v1/cart").set(bearer(user.accessToken))).body
      .data.items[1].id as string;

    const updated = await request(app)
      .patch(`/api/v1/cart/items/${shirtLine}`)
      .set(bearer(user.accessToken))
      .send({ quantity: 3 });
    expect(updated.body.data.items[0].quantity).toBe(3);

    const digitalQty = await request(app)
      .patch(`/api/v1/cart/items/${ebookLine}`)
      .set(bearer(user.accessToken))
      .send({ quantity: 2 });
    expect(digitalQty.status).toBe(400);

    const removed = await request(app)
      .delete(`/api/v1/cart/items/${shirtLine}`)
      .set(bearer(user.accessToken));
    expect(removed.body.data.items).toHaveLength(1);

    // another user's item id is simply not found
    const stranger = await customer();
    expect(
      (
        await request(app)
          .delete(`/api/v1/cart/items/${ebookLine}`)
          .set(bearer(stranger.accessToken))
      ).status,
    ).toBe(404);

    const cleared = await request(app).delete("/api/v1/cart").set(bearer(user.accessToken));
    expect(cleared.body.data.items).toEqual([]);
    const afterClear = await add(user.accessToken, {
      productId: shirt.id,
      sku: shirtSku,
    });
    expect(afterClear.status).toBe(200);
  });

  it("never loses an update when one user adds items from two tabs at once", async () => {
    const user = await customer();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        add(user.accessToken, { productId: shirt.id, sku: shirtSku, quantity: 1 }),
      ),
    );
    const ok = results.filter((r) => r.status === 200).length;
    // the rest get a clear 409 "try again", never a silent overwrite
    expect(results.every((r) => r.status === 200 || r.status === 409)).toBe(true);
    const cart = await Cart.findOne({ userId: user.userId });
    expect(cart?.items[0]?.quantity).toBe(ok);
  });
});
