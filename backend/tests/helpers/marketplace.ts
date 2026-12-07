import type { Express } from "express";
import request from "supertest";
import { Seller } from "../../src/models/seller.model.js";
import { bearer, createUserAndLogin } from "./auth.js";

// a user with the SELLER role AND an approved seller profile, logged in
export const createSellerAndLogin = async (app: Express) => {
  const user = await createUserAndLogin(app, "SELLER");
  const seller = await Seller.create({
    userId: user.userId,
    businessName: "Test Business",
    businessType: "INDIVIDUAL",
    phone: "+919876543210",
    country: "IN",
    status: "APPROVED",
  });
  return { ...user, sellerId: seller._id.toString() };
};

let storeCounter = 0;

export const createStoreViaApi = async (app: Express, token: string, name?: string) => {
  storeCounter += 1;
  const res = await request(app)
    .post("/api/v1/stores")
    .set(bearer(token))
    .send({
      name: name ?? `Test Store ${storeCounter} ${Date.now()}`,
      supportEmail: "help@example.com",
      address: {
        line1: "1 MG Road",
        city: "Bengaluru",
        state: "KA",
        postalCode: "560001",
        country: "in",
      },
    });
  if (res.status !== 201) throw new Error(`create store failed: ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; slug: string };
};

let skuCounter = 0;
export const uniqueSku = (prefix = "SKU") => {
  skuCounter += 1;
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${skuCounter}`;
};

export const physicalProduct = (storeId: string, overrides: Record<string, unknown> = {}) => ({
  storeId,
  type: "PHYSICAL",
  title: "Handmade Cotton Shirt",
  description: "Soft cotton shirt, made by hand",
  category: "fashion",
  tags: ["cotton", "shirt"],
  variants: [
    { sku: uniqueSku("SHIRT-S"), title: "Small", pricePaise: 99_900, stock: 10 },
    { sku: uniqueSku("SHIRT-M"), title: "Medium", pricePaise: 109_900, stock: 5 },
  ],
  ...overrides,
});

export const digitalProduct = (storeId: string, overrides: Record<string, unknown> = {}) => ({
  storeId,
  type: "DIGITAL",
  title: "Watercolour Brushes Pack",
  category: "art",
  pricePaise: 49_900,
  downloadLimit: 5,
  ...overrides,
});

// open every day 09:00-17:00 india time, 60 minute slots
export const serviceProduct = (storeId: string, overrides: Record<string, unknown> = {}) => ({
  storeId,
  type: "SERVICE",
  title: "Laptop Repair Consultation",
  category: "repairs",
  pricePaise: 150_000,
  location: "ONLINE",
  availability: {
    timezone: "Asia/Kolkata",
    weekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: "09:00", end: "17:00" })),
    durationMinutes: 60,
    minNoticeMinutes: 0,
  },
  ...overrides,
});

export const createProductViaApi = async (
  app: Express,
  token: string,
  body: Record<string, unknown>,
  publish = true,
) => {
  const res = await request(app).post("/api/v1/products").set(bearer(token)).send(body);
  if (res.status !== 201) throw new Error(`create product failed: ${JSON.stringify(res.body)}`);
  const id = res.body.data.id as string;
  if (publish) {
    const pub = await request(app).post(`/api/v1/products/${id}/publish`).set(bearer(token));
    if (pub.status !== 200) throw new Error(`publish failed: ${JSON.stringify(pub.body)}`);
  }
  return res.body.data as {
    id: string;
    slug: string;
    physical: { variants: { sku: string }[] } | null;
  };
};
