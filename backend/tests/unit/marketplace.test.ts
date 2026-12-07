import { describe, expect, it } from "vitest";
import { hasPermission } from "../../src/config/constants.js";
import { priceCart, type CartProductInfo } from "../../src/services/cart.service.js";
import {
  createProductSchema,
  lowestPrice,
  nextStatus,
  publishProblems,
} from "../../src/services/product.service.js";
import {
  cleanFileName,
  createCloudinaryStorage,
  detectFileType,
} from "../../src/services/storage.service.js";
import { multiplyMoney, createMoney } from "../../src/utils/money.js";
import { slugify, slugSchema } from "../../src/utils/validation.js";
import { EXE_FILE, PDF_FILE, PNG_1PX } from "../helpers/storage.js";
import { testConfig } from "../helpers/test-app.js";

describe("marketplace permissions", () => {
  it("lets sellers manage their catalogue and shop, but not moderate", () => {
    expect(hasPermission("SELLER", "products:manage-own")).toBe(true);
    expect(hasPermission("SELLER", "cart:use")).toBe(true);
    expect(hasPermission("SELLER", "catalog:moderate")).toBe(false);
    expect(hasPermission("CUSTOMER", "products:manage-own")).toBe(false);
    expect(hasPermission("ADMIN", "catalog:moderate")).toBe(true);
  });
});

describe("lowestPrice", () => {
  it("uses the cheapest variant for physical products", () => {
    expect(
      lowestPrice({
        type: "PHYSICAL",
        physical: { variants: [{ pricePaise: 500 }, { pricePaise: 300 }, { pricePaise: 900 }] },
      }),
    ).toBe(300);
  });

  it("uses the single price for digital products and services", () => {
    expect(lowestPrice({ type: "DIGITAL", digital: { pricePaise: 4900 } })).toBe(4900);
    expect(lowestPrice({ type: "SERVICE", service: { pricePaise: 150_000 } })).toBe(150_000);
  });
});

describe("publishProblems", () => {
  it("needs a file before a digital product can go live", () => {
    expect(
      publishProblems({ type: "DIGITAL", title: "x", digital: { pricePaise: 100, file: null } }),
    ).toEqual(["Upload the file buyers will receive"]);
    expect(
      publishProblems({
        type: "DIGITAL",
        title: "x",
        digital: { pricePaise: 100, file: { any: 1 } },
      }),
    ).toEqual([]);
  });

  it("needs variants for physical products and opening hours for services", () => {
    expect(publishProblems({ type: "PHYSICAL", title: "x", physical: { variants: [] } })).toContain(
      "Add at least one variant",
    );
    expect(
      publishProblems({ type: "SERVICE", title: "x", service: { pricePaise: 100, weekly: [] } }),
    ).toContain("Add at least one weekly availability window");
  });
});

describe("nextStatus", () => {
  it("allows the normal seller lifecycle", () => {
    expect(nextStatus("publish", "DRAFT")).toBe("PUBLISHED");
    expect(nextStatus("unpublish", "PUBLISHED")).toBe("DRAFT");
    expect(nextStatus("archive", "PUBLISHED")).toBe("ARCHIVED");
    expect(nextStatus("restore", "ARCHIVED")).toBe("DRAFT");
  });

  it("refuses moves that skip steps or undo an admin block", () => {
    expect(nextStatus("publish", "ARCHIVED")).toBeNull();
    expect(nextStatus("publish", "BLOCKED")).toBeNull();
    expect(nextStatus("restore", "BLOCKED")).toBeNull();
    expect(nextStatus("archive", "BLOCKED")).toBeNull();
    expect(nextStatus("unblock", "BLOCKED")).toBe("DRAFT");
    expect(nextStatus("block", "PUBLISHED")).toBe("BLOCKED");
  });
});

describe("createProductSchema", () => {
  const base = { storeId: "64b7f0c2a1b2c3d4e5f60718", title: "A shirt", category: "fashion" };

  it("rejects two variants with the same sku (case-insensitive)", () => {
    const result = createProductSchema.safeParse({
      ...base,
      type: "PHYSICAL",
      variants: [
        { sku: "abc-1", title: "S", pricePaise: 100 },
        { sku: "ABC-1", title: "M", pricePaise: 100 },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("rejects decimal prices and zero prices", () => {
    expect(
      createProductSchema.safeParse({ ...base, type: "DIGITAL", pricePaise: 10.5 }).success,
    ).toBe(false);
    expect(createProductSchema.safeParse({ ...base, type: "DIGITAL", pricePaise: 0 }).success).toBe(
      false,
    );
  });

  it("validates service availability (time zone, overlapping windows)", () => {
    const service = {
      ...base,
      category: "repairs",
      type: "SERVICE",
      pricePaise: 100,
      location: "ONLINE",
      availability: {
        timezone: "Asia/Kolkata",
        weekly: [{ day: 1, start: "09:00", end: "12:00" }],
        durationMinutes: 30,
      },
    };
    expect(createProductSchema.safeParse(service).success).toBe(true);
    expect(
      createProductSchema.safeParse({
        ...service,
        availability: { ...service.availability, timezone: "Nowhere/Land" },
      }).success,
    ).toBe(false);
    expect(
      createProductSchema.safeParse({
        ...service,
        availability: {
          ...service.availability,
          weekly: [
            { day: 1, start: "09:00", end: "12:00" },
            { day: 1, start: "11:00", end: "13:00" },
          ],
        },
      }).success,
    ).toBe(false);
  });
});

describe("priceCart", () => {
  const shirt: CartProductInfo = {
    id: "p1",
    type: "PHYSICAL",
    title: "Shirt",
    storeId: "s1",
    currency: "INR",
    imageUrl: null,
    listed: true,
    physical: { variants: [{ sku: "S", title: "Small", pricePaise: 99_900, available: 3 }] },
    digitalPricePaise: null,
    service: null,
  };
  const ebook: CartProductInfo = {
    ...shirt,
    id: "p2",
    type: "DIGITAL",
    physical: null,
    digitalPricePaise: 49_900,
  };
  const repair: CartProductInfo = {
    ...shirt,
    id: "p3",
    type: "SERVICE",
    physical: null,
    service: {
      pricePaise: 150_000,
      durationMinutes: 60,
      isBookable: (start) => start.toISOString() === "2026-12-10T03:30:00.000Z",
    },
  };
  const products = new Map([
    ["p1", shirt],
    ["p2", ebook],
    ["p3", repair],
  ]);

  it("prices lines from current product data and sums the subtotal in paise", () => {
    const cart = priceCart(
      [
        { id: "a", productId: "p1", sku: "S", slotStart: null, quantity: 2 },
        { id: "b", productId: "p2", sku: null, slotStart: null, quantity: 1 },
        {
          id: "c",
          productId: "p3",
          sku: null,
          slotStart: new Date("2026-12-10T03:30:00Z"),
          quantity: 1,
        },
      ],
      products,
      "INR",
    );
    expect(cart.items.map((i) => i.lineTotalPaise)).toEqual([199_800, 49_900, 150_000]);
    expect(cart.subtotalPaise).toBe(399_700);
    expect(cart.itemCount).toBe(4);
    expect(cart.hasIssues).toBe(false);
    expect(cart.items[2]?.slotEnd).toBe("2026-12-10T04:30:00.000Z");
  });

  it("flags problems and leaves those lines out of the subtotal", () => {
    const cart = priceCart(
      [
        { id: "a", productId: "p1", sku: "S", slotStart: null, quantity: 5 }, // only 3 left
        { id: "b", productId: "gone", sku: null, slotStart: null, quantity: 1 },
        {
          id: "c",
          productId: "p3",
          sku: null,
          slotStart: new Date("2026-12-10T05:00:00Z"),
          quantity: 1,
        },
        { id: "d", productId: "p2", sku: null, slotStart: null, quantity: 1 },
      ],
      products,
      "INR",
    );
    expect(cart.items.map((i) => i.issue)).toEqual([
      "INSUFFICIENT_STOCK",
      "UNAVAILABLE",
      "SLOT_UNAVAILABLE",
      null,
    ]);
    expect(cart.subtotalPaise).toBe(49_900);
    expect(cart.hasIssues).toBe(true);
    expect(cart.items[0]?.maxQuantity).toBe(3);
  });

  it("treats unpublished products and other currencies as unavailable", () => {
    const hidden = new Map([["p1", { ...shirt, listed: false }]]);
    const line = [{ id: "a", productId: "p1", sku: "S", slotStart: null, quantity: 1 }];
    expect(priceCart(line, hidden, "INR").items[0]?.issue).toBe("UNAVAILABLE");
    expect(priceCart(line, products, "USD").items[0]?.issue).toBe("UNAVAILABLE");
  });
});

describe("multiplyMoney", () => {
  it("multiplies with whole quantities only", () => {
    expect(multiplyMoney(createMoney(99_900, "INR"), 3)).toEqual({
      amountPaise: 299_700,
      currency: "INR",
    });
    expect(() => multiplyMoney(createMoney(100, "INR"), 1.5)).toThrow(RangeError);
    expect(() => multiplyMoney(createMoney(100, "INR"), -1)).toThrow(RangeError);
  });
});

describe("slugs", () => {
  it("turns names into url-safe slugs", () => {
    expect(slugify("Asha's Crafts & Co.")).toBe("ashas-crafts-co");
    expect(slugify("  Café Déjà Vu  ")).toBe("cafe-deja-vu");
    expect(slugify("!!!")).toBe("");
  });

  it("rejects reserved and badly formed slugs", () => {
    expect(slugSchema.safeParse("mine").success).toBe(false);
    expect(slugSchema.safeParse("a--b").success).toBe(false);
    expect(slugSchema.safeParse("Good-Name").data).toBe("good-name");
  });
});

describe("upload checks", () => {
  it("detects the real file type from its bytes", async () => {
    await expect(detectFileType(PNG_1PX, ["image/png"])).resolves.toEqual({
      mimeType: "image/png",
      extension: "png",
    });
    await expect(detectFileType(PDF_FILE, ["application/pdf"])).resolves.toMatchObject({
      mimeType: "application/pdf",
    });
  });

  it("rejects an executable or plain text even if it claims to be something else", async () => {
    await expect(detectFileType(EXE_FILE, ["application/pdf", "image/png"])).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      detectFileType(Buffer.from("just text"), ["application/pdf"]),
    ).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it("cleans file names (no paths, no control characters)", () => {
    expect(cleanFileName("../../etc/passwd")).toBe("passwd");
    expect(cleanFileName("C:\\Users\\me\\book.pdf")).toBe("book.pdf");
    expect(cleanFileName("a\u0000b<c>.pdf")).toBe("abc.pdf");
    expect(cleanFileName("")).toBe("file");
  });
});

describe("cloudinary storage", () => {
  it("answers 503 when cloudinary is not configured", async () => {
    const storage = createCloudinaryStorage(testConfig());
    await expect(storage.uploadImage(PNG_1PX, "x")).rejects.toMatchObject({ statusCode: 503 });
  });

  it("builds a signed, expiring private download url without any network call", () => {
    const storage = createCloudinaryStorage(
      testConfig({
        CLOUDINARY_CLOUD_NAME: "demo-cloud",
        CLOUDINARY_API_KEY: "1234",
        CLOUDINARY_API_SECRET: "secret",
      }),
    );
    const expiresAt = new Date("2026-12-07T12:00:00Z");
    const url = new URL(storage.privateDownloadUrl("payflow/digital/abc.pdf", expiresAt));
    expect(url.hostname).toBe("api.cloudinary.com");
    expect(url.pathname).toBe("/v1_1/demo-cloud/raw/download");
    expect(url.searchParams.get("public_id")).toBe("payflow/digital/abc.pdf");
    expect(url.searchParams.get("type")).toBe("private");
    expect(url.searchParams.get("expires_at")).toBe(String(expiresAt.getTime() / 1000));
    expect(url.searchParams.get("signature")).toMatch(/^[a-f0-9]{40}$/);
    // the secret itself never appears in the link
    expect(url.toString()).not.toContain("secret");
  });
});
