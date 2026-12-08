import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MARKETPLACE_LIMITS } from "../../src/config/constants.js";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { Product } from "../../src/models/product.model.js";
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
import { EXE_FILE, PDF_FILE, PNG_1PX } from "../helpers/storage.js";

describe("stores and products (integration)", () => {
  const { app, files } = buildAuthTestApp();

  beforeAll(connectTestDb);
  afterAll(dropTestDb);

  // ---------- stores ----------

  describe("stores", () => {
    it("lets an approved seller create a store with a slug made from its name", async () => {
      const seller = await createSellerAndLogin(app);
      const res = await request(app)
        .post("/api/v1/stores")
        .set(bearer(seller.accessToken))
        .send({
          name: "Asha's Crafts",
          supportEmail: "Help@Asha.example",
          address: {
            line1: "1 MG Road",
            city: "Bengaluru",
            state: "KA",
            postalCode: "560001",
            country: "in",
          },
        });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        slug: "ashas-crafts",
        status: "ACTIVE",
        supportEmail: "help@asha.example",
        address: { country: "IN" },
      });

      const publicView = await request(app).get("/api/v1/stores/ashas-crafts");
      expect(publicView.status).toBe(200);
      // the public view has no full address and no status internals
      expect(publicView.body.data.address).toBeUndefined();
      expect(publicView.body.data.city).toBe("Bengaluru");
    });

    it("refuses a store url (slug) that is taken", async () => {
      const a = await createSellerAndLogin(app);
      const b = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, a.accessToken);
      const res = await request(app)
        .post("/api/v1/stores")
        .set(bearer(b.accessToken))
        .send({
          name: "Anything",
          slug: store.slug,
          supportEmail: "x@example.com",
          address: { line1: "x", city: "x", state: "x", postalCode: "123", country: "IN" },
        });
      expect(res.status).toBe(409);
    });

    it("limits the number of stores per seller", async () => {
      const seller = await createSellerAndLogin(app);
      for (let i = 0; i < MARKETPLACE_LIMITS.STORES_PER_SELLER; i++) {
        await createStoreViaApi(app, seller.accessToken);
      }
      await expect(createStoreViaApi(app, seller.accessToken)).rejects.toThrow(/at most/);
    });

    it("keeps customers and unapproved sellers out", async () => {
      const customer = await createUserAndLogin(app, "CUSTOMER");
      expect(
        (await request(app).get("/api/v1/stores/mine").set(bearer(customer.accessToken))).status,
      ).toBe(403);

      // SELLER role but the profile got suspended
      const seller = await createSellerAndLogin(app);
      await request(app)
        .post(`/api/v1/sellers/${seller.sellerId}/suspend`)
        .set(bearer((await createUserAndLogin(app, "ADMIN")).accessToken))
        .send({ reason: "fraud check" });
      await expect(createStoreViaApi(app, seller.accessToken)).rejects.toThrow(/not active/);
    });

    it("answers 404 when a seller touches another seller's store", async () => {
      const owner = await createSellerAndLogin(app);
      const other = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, owner.accessToken);
      const res = await request(app)
        .patch(`/api/v1/stores/${store.id}`)
        .set(bearer(other.accessToken))
        .send({ name: "Hijacked" });
      expect(res.status).toBe(404);
      expect(
        (await request(app).post(`/api/v1/stores/${store.id}/close`).set(bearer(other.accessToken)))
          .status,
      ).toBe(404);
    });

    it("refuses uploads to another seller's store or product before reading the file", async () => {
      const owner = await createSellerAndLogin(app);
      const other = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, owner.accessToken);
      const product = await createProductViaApi(app, owner.accessToken, physicalProduct(store.id));
      const before = files.uploads.length;
      await request(app)
        .post(`/api/v1/stores/${store.id}/logo`)
        .set(bearer(other.accessToken))
        .attach("file", PNG_1PX, "logo.png")
        .expect(404);
      await request(app)
        .post(`/api/v1/products/${product.id}/images`)
        .set(bearer(other.accessToken))
        .attach("file", PNG_1PX, "a.png")
        .expect(404);
      await request(app)
        .post("/api/v1/products/not-an-id/images")
        .set(bearer(other.accessToken))
        .attach("file", PNG_1PX, "a.png")
        .expect(400);
      expect(files.uploads.length).toBe(before);
      // the owner still can
      await request(app)
        .post(`/api/v1/stores/${store.id}/logo`)
        .set(bearer(owner.accessToken))
        .attach("file", PNG_1PX, "logo.png")
        .expect(200);
    });

    it("hides a closed store and its products, and shows them again when reopened", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(app, seller.accessToken, physicalProduct(store.id));

      await request(app).post(`/api/v1/stores/${store.id}/close`).set(bearer(seller.accessToken));
      expect((await request(app).get(`/api/v1/stores/${store.slug}`)).status).toBe(404);
      expect((await request(app).get(`/api/v1/products/${product.id}`)).status).toBe(404);

      await request(app).post(`/api/v1/stores/${store.id}/open`).set(bearer(seller.accessToken));
      expect((await request(app).get(`/api/v1/products/${product.id}`)).status).toBe(200);
    });

    it("lets an admin suspend a store, which the seller cannot undo", async () => {
      const seller = await createSellerAndLogin(app);
      const admin = await createUserAndLogin(app, "ADMIN");
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(app, seller.accessToken, physicalProduct(store.id));

      const suspend = await request(app)
        .post(`/api/v1/stores/${store.id}/suspend`)
        .set(bearer(admin.accessToken))
        .send({ reason: "counterfeit goods" });
      expect(suspend.status).toBe(200);
      expect((await request(app).get(`/api/v1/products/${product.id}`)).status).toBe(404);

      const reopen = await request(app)
        .post(`/api/v1/stores/${store.id}/open`)
        .set(bearer(seller.accessToken));
      expect(reopen.status).toBe(403);

      await request(app)
        .post(`/api/v1/stores/${store.id}/reinstate`)
        .set(bearer(admin.accessToken));
      expect((await request(app).get(`/api/v1/products/${product.id}`)).status).toBe(200);
      expect(await AuditLog.countDocuments({ action: "store.suspended", targetId: store.id })).toBe(
        1,
      );
    });

    it("hides everything of a suspended seller and restores it on reactivation", async () => {
      const seller = await createSellerAndLogin(app);
      const admin = await createUserAndLogin(app, "ADMIN");
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(app, seller.accessToken, physicalProduct(store.id));

      await request(app)
        .post(`/api/v1/sellers/${seller.sellerId}/suspend`)
        .set(bearer(admin.accessToken))
        .send({ reason: "chargebacks" });
      expect((await request(app).get(`/api/v1/stores/${store.slug}`)).status).toBe(404);
      expect((await request(app).get(`/api/v1/products/${product.id}`)).status).toBe(404);

      await request(app)
        .post(`/api/v1/sellers/${seller.sellerId}/reactivate`)
        .set(bearer(admin.accessToken));
      expect((await request(app).get(`/api/v1/products/${product.id}`)).status).toBe(200);
    });
  });

  // ---------- uploads ----------

  describe("uploads", () => {
    it("uploads a store logo and deletes the old one when replaced", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const upload = () =>
        request(app)
          .post(`/api/v1/stores/${store.id}/logo`)
          .set(bearer(seller.accessToken))
          .attach("file", PNG_1PX, "logo.png");

      const first = await upload();
      expect(first.status).toBe(200);
      expect(first.body.data.logoUrl).toMatch(/^https:\/\/res\.cloudinary\.test\//);
      const firstId = files.uploads.at(-1)?.publicId;

      await upload();
      expect(files.deleted).toContain(firstId);
    });

    it("adds a product image and deletes it by the id the api returned", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(
        app,
        seller.accessToken,
        physicalProduct(store.id),
        false,
      );

      const added = await request(app)
        .post(`/api/v1/products/${product.id}/images`)
        .set(bearer(seller.accessToken))
        .attach("file", PNG_1PX, "photo.png");
      expect(added.status).toBe(201);
      const imageId = added.body.data.images[0].id as string;
      expect(imageId).toBe(files.uploads.at(-1)?.publicId);

      const removed = await request(app)
        .delete(`/api/v1/products/${product.id}/images`)
        .query({ imageId })
        .set(bearer(seller.accessToken));
      expect(removed.status).toBe(200);
      expect(removed.body.data.images).toEqual([]);
      expect(files.deleted).toContain(imageId);
    });

    it("checks the real file type, the size, the content type and the login", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const url = `/api/v1/stores/${store.id}/logo`;

      // an exe renamed to .png
      const fake = await request(app)
        .post(url)
        .set(bearer(seller.accessToken))
        .attach("file", EXE_FILE, "logo.png");
      expect(fake.status).toBe(400);

      const big = await request(app)
        .post(url)
        .set(bearer(seller.accessToken))
        .attach("file", Buffer.concat([PNG_1PX, Buffer.alloc(6 * 1024 * 1024)]), "big.png");
      expect(big.status).toBe(413);

      const json = await request(app).post(url).set(bearer(seller.accessToken)).send({ file: "x" });
      expect(json.status).toBe(415);

      const anonymous = await request(app).post(url).attach("file", PNG_1PX, "logo.png");
      expect(anonymous.status).toBe(401);

      const other = await createSellerAndLogin(app);
      const notMine = await request(app)
        .post(url)
        .set(bearer(other.accessToken))
        .attach("file", PNG_1PX, "logo.png");
      expect(notMine.status).toBe(404);
    });
  });

  // ---------- products ----------

  describe("products", () => {
    it("creates a physical product as a draft that is not public until published", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(
        app,
        seller.accessToken,
        physicalProduct(store.id),
        false,
      );

      expect((await request(app).get(`/api/v1/products/${product.id}`)).status).toBe(404);

      const mine = await request(app)
        .get(`/api/v1/products/mine/${product.id}`)
        .set(bearer(seller.accessToken));
      expect(mine.body.data).toMatchObject({ status: "DRAFT", pricePaise: 99_900 });
      expect(mine.body.data.physical.variants[0]).toMatchObject({
        onHand: 10,
        reserved: 0,
        available: 10,
      });

      await request(app)
        .post(`/api/v1/products/${product.id}/publish`)
        .set(bearer(seller.accessToken));
      const pub = await request(app).get(`/api/v1/products/${product.slug}`);
      expect(pub.status).toBe(200);
      // the public view shows what is available, not the stock internals
      expect(pub.body.data.physical.variants[0].available).toBe(10);
      expect(pub.body.data.physical.variants[0].onHand).toBeUndefined();
      expect(pub.body.data.status).toBeUndefined();
    });

    it("keeps SKUs unique per seller, but two sellers may use the same SKU", async () => {
      const a = await createSellerAndLogin(app);
      const b = await createSellerAndLogin(app);
      const storeA = await createStoreViaApi(app, a.accessToken);
      const storeB = await createStoreViaApi(app, b.accessToken);
      const sku = uniqueSku("SAME");
      const body = (storeId: string) =>
        physicalProduct(storeId, { variants: [{ sku, title: "One", pricePaise: 100, stock: 1 }] });

      await createProductViaApi(app, a.accessToken, body(storeA.id));
      const again = await request(app)
        .post("/api/v1/products")
        .set(bearer(a.accessToken))
        .send(body(storeA.id));
      expect(again.status).toBe(409);

      const otherSeller = await request(app)
        .post("/api/v1/products")
        .set(bearer(b.accessToken))
        .send(body(storeB.id));
      expect(otherSeller.status).toBe(201);
    });

    it("does not let a seller create products in someone else's store or read their products", async () => {
      const owner = await createSellerAndLogin(app);
      const other = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, owner.accessToken);
      const product = await createProductViaApi(app, owner.accessToken, physicalProduct(store.id));

      const create = await request(app)
        .post("/api/v1/products")
        .set(bearer(other.accessToken))
        .send(physicalProduct(store.id));
      expect(create.status).toBe(404);

      for (const res of [
        await request(app)
          .get(`/api/v1/products/mine/${product.id}`)
          .set(bearer(other.accessToken)),
        await request(app)
          .patch(`/api/v1/products/${product.id}`)
          .set(bearer(other.accessToken))
          .send({ title: "Mine now" }),
        await request(app)
          .patch(
            `/api/v1/products/${product.id}/variants/${product.physical?.variants[0]?.sku ?? ""}/stock`,
          )
          .set(bearer(other.accessToken))
          .send({ mode: "set", quantity: 0 }),
        await request(app)
          .post(`/api/v1/products/${product.id}/archive`)
          .set(bearer(other.accessToken)),
      ]) {
        expect(res.status).toBe(404);
      }
    });

    it("needs an uploaded file before a digital product can be published", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(
        app,
        seller.accessToken,
        digitalProduct(store.id),
        false,
      );

      const early = await request(app)
        .post(`/api/v1/products/${product.id}/publish`)
        .set(bearer(seller.accessToken));
      expect(early.status).toBe(409);
      expect(early.body.error.details[0].message).toMatch(/Upload the file/);

      const wrongType = await request(app)
        .put(`/api/v1/products/${product.id}/file`)
        .set(bearer(seller.accessToken))
        .attach("file", EXE_FILE, "brushes.pdf");
      expect(wrongType.status).toBe(400);

      const upload = await request(app)
        .put(`/api/v1/products/${product.id}/file`)
        .set(bearer(seller.accessToken))
        .attach("file", PDF_FILE, "../../Brushes Pack.pdf");
      expect(upload.status).toBe(200);
      expect(upload.body.data.digital.file).toMatchObject({
        fileName: "Brushes Pack.pdf",
        mimeType: "application/pdf",
        bytes: PDF_FILE.length,
      });
      expect(upload.body.data.digital.file.sha256).toMatch(/^[a-f0-9]{64}$/);
      // the storage id never leaves the server
      expect(JSON.stringify(upload.body)).not.toContain("payflow/digital/");

      expect(
        (
          await request(app)
            .post(`/api/v1/products/${product.id}/publish`)
            .set(bearer(seller.accessToken))
        ).status,
      ).toBe(200);
    });

    it("gives only the owner a short-lived download link", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(
        app,
        seller.accessToken,
        digitalProduct(store.id),
        false,
      );
      await request(app)
        .put(`/api/v1/products/${product.id}/file`)
        .set(bearer(seller.accessToken))
        .attach("file", PDF_FILE, "book.pdf");

      const before = Date.now();
      const res = await request(app)
        .get(`/api/v1/products/${product.id}/file/download-url`)
        .set(bearer(seller.accessToken));
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
      const expiresAt = Date.parse(res.body.data.expiresAt);
      // DOWNLOAD_URL_TTL_SECONDS defaults to 5 minutes
      expect(expiresAt - before).toBeGreaterThan(290_000);
      expect(expiresAt - before).toBeLessThan(310_000);

      const other = await createSellerAndLogin(app);
      const stranger = await request(app)
        .get(`/api/v1/products/${product.id}/file/download-url`)
        .set(bearer(other.accessToken));
      expect(stranger.status).toBe(404);
    });

    it("keeps the catalogue price equal to the cheapest variant", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(app, seller.accessToken, physicalProduct(store.id));
      const skus = product.physical?.variants.map((v) => v.sku) ?? [];

      const added = await request(app)
        .post(`/api/v1/products/${product.id}/variants`)
        .set(bearer(seller.accessToken))
        .send({ sku: uniqueSku("XS"), title: "Extra small", pricePaise: 50_000, stock: 1 });
      expect(added.status).toBe(201);
      expect(added.body.data.pricePaise).toBe(50_000);
      expect((await Product.findById(product.id))?.pricePaise).toBe(50_000);

      await request(app)
        .patch(`/api/v1/products/${product.id}/variants/${skus[0] ?? ""}`)
        .set(bearer(seller.accessToken))
        .send({ pricePaise: 10_000 });
      expect((await Product.findById(product.id))?.pricePaise).toBe(10_000);

      // the same sku twice on one product is refused
      const dup = await request(app)
        .post(`/api/v1/products/${product.id}/variants`)
        .set(bearer(seller.accessToken))
        .send({ sku: skus[1], title: "Dup", pricePaise: 1, stock: 0 });
      expect(dup.status).toBe(409);
    });

    it("refuses to remove the last variant", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const sku = uniqueSku("ONLY");
      const product = await createProductViaApi(
        app,
        seller.accessToken,
        physicalProduct(store.id, {
          variants: [{ sku, title: "Only", pricePaise: 100, stock: 1 }],
        }),
      );
      const res = await request(app)
        .delete(`/api/v1/products/${product.id}/variants/${sku}`)
        .set(bearer(seller.accessToken));
      expect(res.status).toBe(409);
    });

    it("validates service availability and serves bookable slots", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);

      const badZone = await request(app)
        .post("/api/v1/products")
        .set(bearer(seller.accessToken))
        .send(
          serviceProduct(store.id, {
            availability: { ...serviceProduct("x").availability, timezone: "Mars/Base" },
          }),
        );
      expect(badZone.status).toBe(400);

      const product = await createProductViaApi(app, seller.accessToken, serviceProduct(store.id));
      const from = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
      const res = await request(app)
        .get(`/api/v1/products/${product.id}/slots`)
        .query({ from: from.toISOString(), to: to.toISOString() });
      expect(res.status).toBe(200);
      // 09:00-17:00 every day = 8 one-hour slots in any 24h range
      expect(res.body.data.slots).toHaveLength(8);
      expect(res.body.data.slots[0]).toMatchObject({ capacity: 1, remaining: 1 });
      // every slot starts on the half hour in UTC (india is +5:30)
      for (const slot of res.body.data.slots) expect(slot.start).toMatch(/T\d\d:30:00\.000Z$/);

      const tooLong = await request(app)
        .get(`/api/v1/products/${product.id}/slots`)
        .query({
          from: from.toISOString(),
          to: new Date(from.getTime() + 40 * 86_400_000).toISOString(),
        });
      expect(tooLong.status).toBe(400);
    });

    it("lets an admin block a product, which the seller cannot republish", async () => {
      const seller = await createSellerAndLogin(app);
      const admin = await createUserAndLogin(app, "ADMIN");
      const store = await createStoreViaApi(app, seller.accessToken);
      const product = await createProductViaApi(app, seller.accessToken, physicalProduct(store.id));

      const block = await request(app)
        .post(`/api/v1/products/${product.id}/block`)
        .set(bearer(admin.accessToken))
        .send({ reason: "prohibited item" });
      expect(block.status).toBe(200);
      expect((await request(app).get(`/api/v1/products/${product.id}`)).status).toBe(404);

      for (const action of ["publish", "restore", "archive"]) {
        const res = await request(app)
          .post(`/api/v1/products/${product.id}/${action}`)
          .set(bearer(seller.accessToken));
        expect(res.status).toBe(409);
      }
      // sellers cannot use the admin endpoint
      expect(
        (
          await request(app)
            .post(`/api/v1/products/${product.id}/unblock`)
            .set(bearer(seller.accessToken))
        ).status,
      ).toBe(403);

      const listed = await request(app)
        .get("/api/v1/admin/products")
        .query({ status: "BLOCKED" })
        .set(bearer(admin.accessToken));
      expect(listed.body.data.map((p: { id: string }) => p.id)).toContain(product.id);
    });
  });

  // ---------- inventory ----------

  describe("inventory", () => {
    const setup = async (stock: number) => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const sku = uniqueSku("INV");
      const product = await createProductViaApi(
        app,
        seller.accessToken,
        physicalProduct(store.id, { variants: [{ sku, title: "One", pricePaise: 100, stock }] }),
      );
      const url = `/api/v1/products/${product.id}/variants/${sku}/stock`;
      return { seller, product, sku, url };
    };

    it("adjusts and sets stock, and audits every change", async () => {
      const { seller, product, url } = await setup(5);
      const adjust = await request(app)
        .patch(url)
        .set(bearer(seller.accessToken))
        .send({ mode: "adjust", quantity: 3 });
      expect(adjust.body.data.physical.variants[0]).toMatchObject({ onHand: 8, available: 8 });

      const set = await request(app)
        .patch(url)
        .set(bearer(seller.accessToken))
        .send({ mode: "set", quantity: 2 });
      expect(set.body.data.physical.variants[0]).toMatchObject({ onHand: 2, available: 2 });

      const tooMuch = await request(app)
        .patch(url)
        .set(bearer(seller.accessToken))
        .send({ mode: "adjust", quantity: -3 });
      expect(tooMuch.status).toBe(409);
      expect(
        await AuditLog.countDocuments({ action: "product.stock_changed", targetId: product.id }),
      ).toBe(2);
    });

    it("never goes below zero when 20 decrements race for 10 units", async () => {
      const { seller, product, sku, url } = await setup(10);
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          request(app)
            .patch(url)
            .set(bearer(seller.accessToken))
            .send({ mode: "adjust", quantity: -1 }),
        ),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(10);
      expect(results.filter((r) => r.status === 409)).toHaveLength(10);

      const variant = (await Product.findById(product.id))?.physical?.variants.find(
        (v) => v.sku === sku,
      );
      expect(variant).toMatchObject({ onHand: 0, available: 0, reserved: 0 });
    });

    it("refuses to set stock below what is reserved for checkouts", async () => {
      const { seller, product, sku, url } = await setup(10);
      // pretend a checkout (phase 4) reserved 4 units
      await Product.updateOne(
        { _id: product.id, "physical.variants.sku": sku },
        { $inc: { "physical.variants.$.reserved": 4, "physical.variants.$.available": -4 } },
      );
      const res = await request(app)
        .patch(url)
        .set(bearer(seller.accessToken))
        .send({ mode: "set", quantity: 3 });
      expect(res.status).toBe(409);
      const ok = await request(app)
        .patch(url)
        .set(bearer(seller.accessToken))
        .send({ mode: "set", quantity: 6 });
      expect(ok.body.data.physical.variants[0]).toMatchObject({
        onHand: 6,
        reserved: 4,
        available: 2,
      });
    });
  });

  // ---------- search ----------

  describe("search", () => {
    it("finds products by text, filters and sorts them, and hides unlisted ones", async () => {
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const word = `zq${Date.now().toString(36)}`;
      const make = (title: string, price: number, stock: number, publish = true) =>
        createProductViaApi(
          app,
          seller.accessToken,
          physicalProduct(store.id, {
            title: `${title} ${word}`,
            variants: [{ sku: uniqueSku("S"), title: "One", pricePaise: price, stock }],
          }),
          publish,
        );

      const cheap = await make("Cheap mug", 10_000, 0);
      const mid = await make("Ceramic mug", 50_000, 3);
      const pricey = await make("Designer mug", 90_000, 1);
      await make("Draft mug", 20_000, 1, false);

      const all = await request(app).get("/api/v1/products").query({ q: word, sort: "price_asc" });
      expect(all.status).toBe(200);
      expect(all.body.data.map((p: { id: string }) => p.id)).toEqual([cheap.id, mid.id, pricey.id]);
      expect(all.body.meta.total).toBe(3);

      const range = await request(app)
        .get("/api/v1/products")
        .query({ q: word, minPrice: "20000", maxPrice: "60000" });
      expect(range.body.data.map((p: { id: string }) => p.id)).toEqual([mid.id]);

      const inStock = await request(app)
        .get("/api/v1/products")
        .query({ q: word, inStock: "true", sort: "price_desc" });
      expect(inStock.body.data.map((p: { id: string }) => p.id)).toEqual([pricey.id, mid.id]);

      const relevance = await request(app)
        .get("/api/v1/products")
        .query({ q: `ceramic ${word}` });
      expect(relevance.body.data[0].id).toBe(mid.id);
    });

    it("validates search input", async () => {
      expect((await request(app).get("/api/v1/products").query({ sort: "relevance" })).status).toBe(
        400,
      );
      expect(
        (await request(app).get("/api/v1/products").query({ minPrice: "5", maxPrice: "1" })).status,
      ).toBe(400);
      expect(
        (await request(app).get("/api/v1/products").query({ category: "weapons" })).status,
      ).toBe(400);
      expect((await request(app).get("/api/v1/products").query({ limit: "1000" })).status).toBe(
        400,
      );
    });

    it("ignores operator-looking query keys (they never reach mongodb)", async () => {
      // the "simple" query parser keeps "type[$ne]" as a plain key name, and zod
      // drops keys it does not know, so this is the same as no type filter at all
      const seller = await createSellerAndLogin(app);
      const store = await createStoreViaApi(app, seller.accessToken);
      const word = `inj${Date.now().toString(36)}`;
      const product = await createProductViaApi(
        app,
        seller.accessToken,
        physicalProduct(store.id, { title: `Lamp ${word}` }),
      );
      const res = await request(app).get(`/api/v1/products?q=${word}&type[$ne]=PHYSICAL`);
      expect(res.status).toBe(200);
      expect(res.body.data.map((p: { id: string }) => p.id)).toEqual([product.id]);
    });
  });
});
