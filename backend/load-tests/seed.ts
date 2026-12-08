// sets up data for the k6 load tests against a RUNNING api (see docs/load-testing.md):
// one approved seller with a store, a catalogue of published products, one
// "scarce" lamp with little stock (the overselling test), and customers who can
// log in. users are written straight to the database (sign-up emails and seller
// approval are not what we load test); everything else goes through the api.
//
//   LOAD_API_URL=http://127.0.0.1:4100 MONGODB_URI=... npx tsx load-tests/seed.ts
//
// writes load-tests/.seed.json for the k6 scripts. run it against a throwaway
// database only: it adds users with a known password.
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { connectDB, disconnectDB } from "../src/config/db.js";
import { Seller } from "../src/models/seller.model.js";
import { User } from "../src/models/user.model.js";
import { hashPassword } from "../src/services/auth.service.js";

const API = (process.env.LOAD_API_URL ?? "http://127.0.0.1:4100") + "/api/v1";
const MONGODB_URI = process.env.MONGODB_URI ?? "";
const CUSTOMERS = Number(process.env.LOAD_CUSTOMERS ?? 50);
const SCARCE_STOCK = Number(process.env.LOAD_SCARCE_STOCK ?? 10);
const PASSWORD = "Load-test-password-1";
const run = randomUUID().slice(0, 8);

const call = async (method: string, path: string, token: string | null, body?: unknown) => {
  const res = await fetch(API + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: unknown };
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json.error)}`);
  return json.data ?? {};
};

const login = async (email: string) =>
  (await call("POST", "/auth/login", null, { email, password: PASSWORD })).accessToken as string;

const main = async () => {
  if (!MONGODB_URI.includes("load")) {
    throw new Error(
      "Refusing to seed: MONGODB_URI must point at a load-test database (name with 'load')",
    );
  }
  await connectDB(MONGODB_URI, true);
  const passwordHash = await hashPassword(PASSWORD);

  // the seller
  const sellerEmail = `load-seller-${run}@example.com`;
  const sellerUser = await User.create({
    email: sellerEmail,
    name: "Load Seller",
    passwordHash,
    role: "SELLER",
    emailVerifiedAt: new Date(),
  });
  await Seller.create({
    userId: sellerUser._id,
    businessName: "Load Test Traders",
    businessType: "INDIVIDUAL",
    phone: "+919876543210",
    country: "IN",
    status: "APPROVED",
  });
  const sellerToken = await login(sellerEmail);
  const store = await call("POST", "/stores", sellerToken, {
    name: `Load Store ${run}`,
    supportEmail: "help@example.com",
    address: {
      line1: "1 MG Road",
      city: "Bengaluru",
      state: "KA",
      postalCode: "560001",
      country: "IN",
    },
  });

  const product = async (title: string, stock: number, pricePaise: number) => {
    const sku = `LOAD-${run}-${title.replace(/\W+/g, "-").toUpperCase()}`;
    const made = await call("POST", "/products", sellerToken, {
      storeId: store.id,
      type: "PHYSICAL",
      title,
      description: "Made for the load test",
      category: "home",
      tags: ["load"],
      variants: [{ sku, title: "Standard", pricePaise, stock }],
    });
    await call("POST", `/products/${String(made.id)}/publish`, sellerToken);
    return { id: String(made.id), slug: String(made.slug), sku };
  };

  const catalogue = [];
  for (let i = 1; i <= 20; i += 1) {
    catalogue.push(await product(`Brass Lamp ${i}`, 1_000, 10_000 + i * 100));
  }
  const scarce = await product("Scarce Lamp", SCARCE_STOCK, 25_000);

  // customers
  const customers: string[] = [];
  for (let i = 1; i <= CUSTOMERS; i += 1) {
    const email = `load-customer-${run}-${i}@example.com`;
    customers.push(email);
  }
  await User.insertMany(
    customers.map((email, i) => ({
      email,
      name: `Load Customer ${i + 1}`,
      passwordHash,
      role: "CUSTOMER",
      emailVerifiedAt: new Date(),
    })),
  );

  const seed = { run, password: PASSWORD, catalogue, scarce, scarceStock: SCARCE_STOCK, customers };
  await writeFile(new URL("./.seed.json", import.meta.url), JSON.stringify(seed, null, 2));
  console.log(
    `seeded run ${run}: ${catalogue.length} products, scarce stock ${SCARCE_STOCK}, ${customers.length} customers`,
  );
};

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void disconnectDB());
