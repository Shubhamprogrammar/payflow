import { randomBytes } from "node:crypto";
import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import {
  ALLOWED_DIGITAL_FILE_TYPES,
  MARKETPLACE_LIMITS,
  MAX_TAX_RATE_BPS,
  PRODUCT_CATEGORIES,
  PRODUCT_STATUSES,
  PRODUCT_TYPES,
  SERVICE_LOCATIONS,
  type ProductStatus,
} from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import {
  Product,
  toOwnerProduct,
  toPublicProduct,
  type ProductDocument,
} from "../models/product.model.js";
import {
  generateSlots,
  hasOverlappingWindows,
  isValidTimezone,
  TIME_PATTERN,
  toMinutes,
  type Availability,
} from "../utils/availability.js";
import {
  badRequest,
  conflict,
  createAppError,
  forbidden,
  isDuplicateKeyError,
  notFound,
} from "../utils/errors.js";
import {
  amountPaiseSchema,
  currencySchema,
  objectIdSchema,
  paginationQuerySchema,
  slugify,
} from "../utils/validation.js";
import { BookingSlot } from "../models/booking-slot.model.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import { getApprovedSeller } from "./seller.service.js";
import { cleanFileName, detectFileType, sha256Of, uploadCheckedImage } from "./storage.service.js";
import { deleteQuietly, getOwnedStore, type MarketplaceDeps } from "./store.service.js";

// ---------- input schemas ----------

const priceSchema = amountPaiseSchema.min(1, "Price must be at least 1 paisa");

const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,63}$/, "SKU: letters, digits, '-' and '_', up to 64 characters");

const variantFieldsSchema = z.object({
  title: z.string().trim().min(1).max(100),
  options: z
    .array(
      z.object({ name: z.string().trim().min(1).max(40), value: z.string().trim().min(1).max(60) }),
    )
    .max(5)
    .default([]),
  pricePaise: priceSchema,
  compareAtPricePaise: amountPaiseSchema.nullable().optional(),
  weightGrams: z.number().int().min(0).max(1_000_000).nullable().optional(),
});

const newVariantSchema = variantFieldsSchema.extend({
  sku: skuSchema,
  // units in the warehouse when the variant is created
  stock: z.number().int().min(0).max(1_000_000).default(0),
});

export const addVariantSchema = newVariantSchema;
export const updateVariantSchema = variantFieldsSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Send at least one field to change");

const shippingSchema = z.object({
  weightGrams: z.number().int().min(0).max(1_000_000).nullable().optional(),
  lengthCm: z.number().int().min(0).max(1000).nullable().optional(),
  widthCm: z.number().int().min(0).max(1000).nullable().optional(),
  heightCm: z.number().int().min(0).max(1000).nullable().optional(),
  processingDays: z.number().int().min(0).max(60).default(2),
  chargePaise: amountPaiseSchema.default(0),
});

const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const availabilitySchema = z
  .object({
    timezone: z
      .string()
      .refine(isValidTimezone, "Unknown time zone, use an IANA name like Asia/Kolkata"),
    weekly: z
      .array(
        z
          .object({
            day: z.number().int().min(0).max(6),
            start: z.string().regex(TIME_PATTERN, "Use HH:MM (24h)"),
            end: z.string().regex(TIME_PATTERN, "Use HH:MM (24h)"),
          })
          .refine((w) => toMinutes(w.start) < toMinutes(w.end), "end must be after start"),
      )
      .min(1)
      .max(50),
    durationMinutes: z.number().int().min(5).max(480),
    bufferMinutes: z.number().int().min(0).max(240).default(0),
    capacity: z.number().int().min(1).max(500).default(1),
    bookingWindowDays: z.number().int().min(1).max(365).default(60),
    minNoticeMinutes: z.number().int().min(0).max(10_080).default(60),
    blockedDates: z.array(dateKeySchema).max(366).default([]),
  })
  .refine((a) => !hasOverlappingWindows(a.weekly), "Weekly windows on the same day overlap");

const taxRateSchema = z.number().int().min(0).max(MAX_TAX_RATE_BPS);

const tagsSchema = z
  .array(z.string().trim().toLowerCase().min(1).max(30))
  .max(10)
  .transform((tags) => [...new Set(tags)]);

const baseProductSchema = z.object({
  storeId: objectIdSchema,
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().max(10_000).default(""),
  category: z.enum(PRODUCT_CATEGORIES),
  tags: tagsSchema.default([]),
  currency: currencySchema.default("INR"),
  // gst already included in the price (1800 = 18%)
  taxRateBps: taxRateSchema.default(0),
});

const digitalSettingsSchema = z.object({
  pricePaise: priceSchema,
  compareAtPricePaise: amountPaiseSchema.nullable().optional(),
  downloadLimit: z.number().int().min(1).max(1000).nullable().optional(),
  accessDays: z.number().int().min(1).max(3650).nullable().optional(),
});

const serviceSettingsSchema = z.object({
  pricePaise: priceSchema,
  compareAtPricePaise: amountPaiseSchema.nullable().optional(),
  location: z.enum(SERVICE_LOCATIONS),
  availability: availabilitySchema,
});

export const createProductSchema = z
  .discriminatedUnion("type", [
    baseProductSchema.extend({
      type: z.literal("PHYSICAL"),
      variants: z.array(newVariantSchema).min(1).max(MARKETPLACE_LIMITS.VARIANTS_PER_PRODUCT),
      shipping: shippingSchema.optional(),
    }),
    baseProductSchema.extend({ type: z.literal("DIGITAL") }).extend(digitalSettingsSchema.shape),
    baseProductSchema.extend({ type: z.literal("SERVICE") }).extend(serviceSettingsSchema.shape),
  ])
  .refine(
    (p) =>
      p.type !== "PHYSICAL" || new Set(p.variants.map((v) => v.sku)).size === p.variants.length,
    "Each variant needs a different SKU",
  );

export const updateProductSchema = z
  .object({
    title: z.string().trim().min(3).max(150),
    description: z.string().trim().max(10_000),
    category: z.enum(PRODUCT_CATEGORIES),
    tags: tagsSchema,
    taxRateBps: taxRateSchema,
    // only for the matching product type
    shipping: shippingSchema,
    digital: digitalSettingsSchema.partial(),
    service: serviceSettingsSchema.partial(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Send at least one field to change");

export const stockSchema = z.discriminatedUnion("mode", [
  // "we counted 40 units on the shelf"
  z.object({ mode: z.literal("set"), quantity: z.number().int().min(0).max(1_000_000) }),
  // "a delivery of +20 arrived" / "3 were damaged: -3"
  z.object({
    mode: z.literal("adjust"),
    quantity: z
      .number()
      .int()
      .min(-1_000_000)
      .max(1_000_000)
      .refine((n) => n !== 0, "Adjust by a non-zero amount"),
  }),
]);

export const myProductsQuerySchema = paginationQuerySchema.extend({
  storeId: objectIdSchema.optional(),
  status: z.enum(PRODUCT_STATUSES).optional(),
  type: z.enum(PRODUCT_TYPES).optional(),
});

export const searchQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  type: z.enum(PRODUCT_TYPES).optional(),
  category: z.enum(PRODUCT_CATEGORIES).optional(),
  storeId: objectIdSchema.optional(),
  currency: currencySchema.optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  inStock: z.enum(["true", "false"]).optional(),
  sort: z.enum(["relevance", "newest", "price_asc", "price_desc"]).optional(),
});

export const slotsQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const imageQuerySchema = z.object({ imageId: z.string().min(1).max(300) });

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type SearchQuery = z.infer<typeof searchQuerySchema>;

// ---------- pure rules (unit tested) ----------

interface PriceSource {
  type: string;
  physical?: { variants: { pricePaise: number }[] } | null;
  digital?: { pricePaise: number } | null;
  service?: { pricePaise: number } | null;
}

// the "from" price shown in the catalogue: the cheapest variant, or the price
export const lowestPrice = (product: PriceSource) => {
  if (product.type === "PHYSICAL") {
    const prices = product.physical?.variants.map((v) => v.pricePaise) ?? [];
    return prices.length > 0 ? Math.min(...prices) : 0;
  }
  if (product.type === "DIGITAL") return product.digital?.pricePaise ?? 0;
  return product.service?.pricePaise ?? 0;
};

interface PublishSource extends PriceSource {
  title: string;
  digital?: { pricePaise: number; file?: unknown } | null;
  service?: { pricePaise: number; weekly?: unknown[] } | null;
}

// what is missing before a product can go live. empty list = ready.
export const publishProblems = (product: PublishSource) => {
  const problems: string[] = [];
  if (product.type === "PHYSICAL" && (product.physical?.variants.length ?? 0) === 0) {
    problems.push("Add at least one variant");
  }
  if (product.type === "DIGITAL" && !product.digital?.file) {
    problems.push("Upload the file buyers will receive");
  }
  if (product.type === "SERVICE" && (product.service?.weekly?.length ?? 0) === 0) {
    problems.push("Add at least one weekly availability window");
  }
  if (lowestPrice(product) < 1) problems.push("Set a price");
  return problems;
};

export type ProductAction = "publish" | "unpublish" | "archive" | "restore" | "block" | "unblock";

// allowed status moves. sellers use the first four, admins the last two.
const TRANSITIONS: Record<ProductAction, { from: ProductStatus[]; to: ProductStatus }> = {
  publish: { from: ["DRAFT"], to: "PUBLISHED" },
  unpublish: { from: ["PUBLISHED"], to: "DRAFT" },
  archive: { from: ["DRAFT", "PUBLISHED"], to: "ARCHIVED" },
  restore: { from: ["ARCHIVED"], to: "DRAFT" },
  block: { from: ["DRAFT", "PUBLISHED", "ARCHIVED"], to: "BLOCKED" },
  unblock: { from: ["BLOCKED"], to: "DRAFT" },
};

const AUDIT_ACTIONS: Record<ProductAction, string> = {
  publish: "product.published",
  unpublish: "product.unpublished",
  archive: "product.archived",
  restore: "product.restored",
  block: "product.blocked",
  unblock: "product.unblocked",
};

export const nextStatus = (action: ProductAction, current: ProductStatus) => {
  const rule = TRANSITIONS[action];
  return rule.from.includes(current) ? rule.to : null;
};

// ---------- helpers ----------

// a product the user owns. someone else's product answers 404.
export const getOwnedProduct = async (userId: string, productId: string) => {
  const product = await Product.findOne({ _id: productId, ownerUserId: userId });
  if (!product) throw notFound("Product not found");
  return product;
};

const requireType = (product: ProductDocument, type: string) => {
  if (product.type !== type) throw badRequest(`Only ${type.toLowerCase()} products have this`);
};

// recompute the catalogue price from the variants inside mongodb, in one atomic step
// (an aggregation pipeline update), so two price edits at once cannot leave it wrong
const refreshVariantPrice = async (productId: string) => {
  await Product.updateOne(
    { _id: productId },
    [
      { $set: { pricePaise: { $min: "$physical.variants.pricePaise" } } },
      // mongoose 9 only runs array (pipeline) updates when asked explicitly
    ],
    { updatePipeline: true },
  );
};

export const availabilityFor = (product: ProductDocument): Availability | null => {
  const s = product.service;
  if (!s) return null;
  return {
    timezone: s.timezone,
    weekly: s.weekly.map((w) => ({ day: w.day, start: w.start, end: w.end })),
    durationMinutes: s.durationMinutes,
    bufferMinutes: s.bufferMinutes,
    capacity: s.capacity,
    bookingWindowDays: s.bookingWindowDays,
    minNoticeMinutes: s.minNoticeMinutes,
    blockedDates: s.blockedDates,
  };
};

// ---------- seller: create / update ----------

export const createProduct = async (user: AuthUser, input: CreateProductInput) => {
  const seller = await getApprovedSeller(user.id);
  const store = await getOwnedStore(user.id, input.storeId);
  if (store.status === "SUSPENDED") throw forbidden("This store was suspended by an admin");

  const fields: Record<string, unknown> = {
    storeId: store._id,
    sellerId: seller._id,
    ownerUserId: user.id,
    type: input.type,
    title: input.title,
    // random suffix so two "Blue T-Shirt"s do not clash
    slug: `${slugify(input.title) || "product"}-${randomBytes(3).toString("hex")}`,
    description: input.description,
    category: input.category,
    tags: input.tags,
    currency: input.currency,
    taxRateBps: input.taxRateBps,
    storeVisible: store.status === "ACTIVE",
  };

  if (input.type === "PHYSICAL") {
    fields.physical = {
      variants: input.variants.map((v) => ({
        sku: v.sku,
        title: v.title,
        options: v.options,
        pricePaise: v.pricePaise,
        compareAtPricePaise: v.compareAtPricePaise ?? null,
        weightGrams: v.weightGrams ?? null,
        onHand: v.stock,
        reserved: 0,
        available: v.stock,
      })),
      shipping: input.shipping ?? {},
    };
  } else if (input.type === "DIGITAL") {
    fields.digital = {
      pricePaise: input.pricePaise,
      compareAtPricePaise: input.compareAtPricePaise ?? null,
      downloadLimit: input.downloadLimit ?? null,
      accessDays: input.accessDays ?? null,
      file: null,
    };
  } else {
    fields.service = {
      pricePaise: input.pricePaise,
      compareAtPricePaise: input.compareAtPricePaise ?? null,
      location: input.location,
      ...input.availability,
    };
  }
  fields.pricePaise = lowestPrice(fields as unknown as PriceSource);

  try {
    const product = await Product.create(fields);
    return toOwnerProduct(product);
  } catch (error) {
    if (isDuplicateKeyError(error))
      throw conflict("One of these SKUs is already used in another of your products");
    throw error;
  }
};

export const listMyProducts = async (
  userId: string,
  query: z.infer<typeof myProductsQuerySchema>,
) => {
  const filter: Record<string, unknown> = { ownerUserId: userId };
  if (query.storeId) filter.storeId = query.storeId;
  if (query.status) filter.status = query.status;
  if (query.type) filter.type = query.type;

  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Product.countDocuments(filter),
  ]);
  return { products: products.map(toOwnerProduct), total };
};

export const getMyProduct = async (userId: string, productId: string) =>
  toOwnerProduct(await getOwnedProduct(userId, productId));

export const updateProduct = async (
  user: AuthUser,
  productId: string,
  input: UpdateProductInput,
) => {
  await getApprovedSeller(user.id);
  const product = await getOwnedProduct(user.id, productId);

  // only $set the exact paths that change, never the whole document: a full save
  // could overwrite stock numbers that changed in the meantime
  const changes: Record<string, unknown> = {};
  if (input.title !== undefined) changes.title = input.title;
  if (input.description !== undefined) changes.description = input.description;
  if (input.category !== undefined) changes.category = input.category;
  if (input.tags !== undefined) changes.tags = input.tags;
  if (input.taxRateBps !== undefined) changes.taxRateBps = input.taxRateBps;

  if (input.shipping) {
    requireType(product, "PHYSICAL");
    changes["physical.shipping"] = input.shipping;
  }
  if (input.digital) {
    requireType(product, "DIGITAL");
    for (const [key, value] of Object.entries(input.digital)) changes[`digital.${key}`] = value;
    if (input.digital.pricePaise !== undefined) changes.pricePaise = input.digital.pricePaise;
  }
  if (input.service) {
    requireType(product, "SERVICE");
    const { availability, ...rest } = input.service;
    for (const [key, value] of Object.entries(rest)) changes[`service.${key}`] = value;
    if (availability) {
      for (const [key, value] of Object.entries(availability)) changes[`service.${key}`] = value;
    }
    if (input.service.pricePaise !== undefined) changes.pricePaise = input.service.pricePaise;
  }

  const updated = await Product.findOneAndUpdate(
    { _id: productId, ownerUserId: user.id },
    { $set: changes },
    { returnDocument: "after", runValidators: true },
  );
  if (!updated) throw notFound("Product not found");
  return toOwnerProduct(updated);
};

// ---------- seller: variants ----------

export const addVariant = async (
  user: AuthUser,
  productId: string,
  input: z.infer<typeof addVariantSchema>,
) => {
  await getApprovedSeller(user.id);
  const product = await getOwnedProduct(user.id, productId);
  requireType(product, "PHYSICAL");

  const lastAllowed = `physical.variants.${MARKETPLACE_LIMITS.VARIANTS_PER_PRODUCT - 1}`;
  let updated;
  try {
    updated = await Product.findOneAndUpdate(
      {
        _id: productId,
        ownerUserId: user.id,
        // only if the sku is new in this product and there is room left
        "physical.variants.sku": mongoose.trusted({ $ne: input.sku }),
        [lastAllowed]: mongoose.trusted({ $exists: false }),
      },
      {
        $push: {
          "physical.variants": {
            sku: input.sku,
            title: input.title,
            options: input.options,
            pricePaise: input.pricePaise,
            compareAtPricePaise: input.compareAtPricePaise ?? null,
            weightGrams: input.weightGrams ?? null,
            onHand: input.stock,
            reserved: 0,
            available: input.stock,
          },
        },
      },
      { returnDocument: "after" },
    );
  } catch (error) {
    if (isDuplicateKeyError(error))
      throw conflict("This SKU is already used in another of your products");
    throw error;
  }
  if (!updated)
    throw conflict("This SKU already exists on the product, or the variant limit is reached");

  await refreshVariantPrice(productId);
  return getMyProduct(user.id, productId);
};

export const updateVariant = async (
  user: AuthUser,
  productId: string,
  sku: string,
  input: z.infer<typeof updateVariantSchema>,
) => {
  await getApprovedSeller(user.id);
  const changes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) changes[`physical.variants.$.${key}`] = value;

  const updated = await Product.findOneAndUpdate(
    { _id: productId, ownerUserId: user.id, "physical.variants.sku": sku.toUpperCase() },
    { $set: changes },
    { returnDocument: "after", runValidators: true },
  );
  if (!updated) throw notFound("Variant not found");

  if (input.pricePaise !== undefined) await refreshVariantPrice(productId);
  return getMyProduct(user.id, productId);
};

export const removeVariant = async (user: AuthUser, productId: string, sku: string) => {
  await getApprovedSeller(user.id);
  const updated = await Product.findOneAndUpdate(
    {
      _id: productId,
      ownerUserId: user.id,
      // nothing reserved for open checkouts, and it is not the last variant
      "physical.variants": mongoose.trusted({
        $elemMatch: { sku: sku.toUpperCase(), reserved: 0 },
      }),
      "physical.variants.1": mongoose.trusted({ $exists: true }),
    },
    { $pull: { "physical.variants": { sku: sku.toUpperCase() } } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw conflict("Variant not found, has reserved stock, or is the product's only variant");
  }
  await refreshVariantPrice(productId);
  return getMyProduct(user.id, productId);
};

// ---------- seller: inventory ----------

// every stock change is one conditional update in mongodb. the filter only matches
// if the result stays valid (available >= 0), so two changes at the same moment
// can never push stock below zero or below what is reserved for checkouts.
export const changeStock = async (
  user: AuthUser,
  productId: string,
  sku: string,
  input: z.infer<typeof stockSchema>,
  meta: RequestMeta,
) => {
  await getApprovedSeller(user.id);
  const product = await getOwnedProduct(user.id, productId);
  requireType(product, "PHYSICAL");
  const normalizedSku = sku.toUpperCase();

  let updated: ProductDocument | null = null;

  if (input.mode === "adjust") {
    const delta = input.quantity;
    updated = await Product.findOneAndUpdate(
      {
        _id: productId,
        ownerUserId: user.id,
        "physical.variants": mongoose.trusted({
          $elemMatch: { sku: normalizedSku, available: { $gte: -delta } },
        }),
      },
      { $inc: { "physical.variants.$.onHand": delta, "physical.variants.$.available": delta } },
      { returnDocument: "after" },
    );
  } else {
    // "set" needs the current reserved count. read it, then write only if it did
    // not change in between (retry a few times if a checkout raced us).
    for (let attempt = 0; attempt < 3 && !updated; attempt++) {
      const fresh = await getOwnedProduct(user.id, productId);
      const variant = fresh.physical?.variants.find((v) => v.sku === normalizedSku);
      if (!variant) throw notFound("Variant not found");
      if (input.quantity < variant.reserved) {
        throw conflict(
          `Cannot set stock below the ${variant.reserved} units reserved for checkouts`,
        );
      }
      updated = await Product.findOneAndUpdate(
        {
          _id: productId,
          ownerUserId: user.id,
          "physical.variants": mongoose.trusted({
            $elemMatch: { sku: normalizedSku, reserved: variant.reserved },
          }),
        },
        {
          $set: {
            "physical.variants.$.onHand": input.quantity,
            "physical.variants.$.available": input.quantity - variant.reserved,
          },
        },
        { returnDocument: "after" },
      );
    }
    if (!updated) throw conflict("Stock changed while saving, try again");
  }

  if (!updated) {
    const exists = product.physical?.variants.some((v) => v.sku === normalizedSku);
    if (!exists) throw notFound("Variant not found");
    throw conflict("Not enough available stock for this change");
  }

  const variant = updated.physical?.variants.find((v) => v.sku === normalizedSku);
  await recordAudit({
    actorId: user.id,
    action: "product.stock_changed",
    targetType: "Product",
    targetId: productId,
    metadata: {
      sku: normalizedSku,
      mode: input.mode,
      quantity: input.quantity,
      onHand: variant?.onHand,
      available: variant?.available,
    },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return toOwnerProduct(updated);
};

// ---------- seller: status ----------

const changeStatus = async (
  filter: Record<string, unknown>,
  action: ProductAction,
  actorId: string,
  meta: RequestMeta,
  reason: string | null,
  session?: ClientSession,
) => {
  const product = await Product.findOne(filter).session(session ?? null);
  if (!product) throw notFound("Product not found");

  const to = nextStatus(action, product.status);
  if (!to) throw conflict(`Cannot ${action} a product that is ${product.status.toLowerCase()}`);

  if (to === "PUBLISHED") {
    const problems = publishProblems(product);
    if (problems.length > 0) {
      throw createAppError(
        "CONFLICT",
        "Product is not ready to publish",
        problems.map((message) => ({ path: "product", message })),
      );
    }
  }

  // only move it if nobody changed the status since we read it
  const updated = await Product.findOneAndUpdate(
    { _id: product._id, status: product.status },
    {
      $set: {
        status: to,
        ...(to === "PUBLISHED" ? { publishedAt: new Date() } : {}),
        ...(action === "block" ? { blockedReason: reason } : {}),
        ...(action === "unblock" ? { blockedReason: null } : {}),
      },
    },
    { returnDocument: "after", ...(session ? { session } : {}) },
  );
  if (!updated) throw conflict("The product changed meanwhile, try again");

  await recordAudit(
    {
      actorId,
      action: AUDIT_ACTIONS[action],
      targetType: "Product",
      targetId: product._id.toString(),
      metadata: { from: product.status, to, ...(reason ? { reason } : {}) },
      ip: meta.ip,
      requestId: meta.requestId,
    },
    session,
  );
  return updated;
};

export const changeMyProductStatus = async (
  user: AuthUser,
  productId: string,
  action: "publish" | "unpublish" | "archive" | "restore",
  meta: RequestMeta,
) => {
  await getApprovedSeller(user.id);
  const updated = await changeStatus(
    { _id: productId, ownerUserId: user.id },
    action,
    user.id,
    meta,
    null,
  );
  return toOwnerProduct(updated);
};

// ---------- seller: images and files ----------

export const addProductImage = async (
  user: AuthUser,
  productId: string,
  data: Buffer,
  deps: MarketplaceDeps,
) => {
  await getApprovedSeller(user.id);
  await getOwnedProduct(user.id, productId);

  const image = await uploadCheckedImage(deps.storage, data, "products", deps.config);
  const lastAllowed = `images.${MARKETPLACE_LIMITS.IMAGES_PER_PRODUCT - 1}`;
  const updated = await Product.findOneAndUpdate(
    { _id: productId, ownerUserId: user.id, [lastAllowed]: mongoose.trusted({ $exists: false }) },
    { $push: { images: image } },
    { returnDocument: "after" },
  );
  if (!updated) {
    await deleteQuietly(deps, "image", () => deps.storage.deleteImage(image.publicId));
    throw conflict(`A product can have at most ${MARKETPLACE_LIMITS.IMAGES_PER_PRODUCT} images`);
  }
  return toOwnerProduct(updated);
};

export const removeProductImage = async (
  user: AuthUser,
  productId: string,
  imageId: string,
  deps: MarketplaceDeps,
) => {
  await getApprovedSeller(user.id);
  const updated = await Product.findOneAndUpdate(
    { _id: productId, ownerUserId: user.id, "images.publicId": imageId },
    { $pull: { images: { publicId: imageId } } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound("Image not found");
  await deleteQuietly(deps, "image", () => deps.storage.deleteImage(imageId));
  return toOwnerProduct(updated);
};

export const uploadDigitalFile = async (
  user: AuthUser,
  productId: string,
  data: Buffer,
  originalName: string,
  deps: MarketplaceDeps,
  meta: RequestMeta,
) => {
  await getApprovedSeller(user.id);
  const product = await getOwnedProduct(user.id, productId);
  requireType(product, "DIGITAL");
  if (data.length > deps.config.storage.fileMaxBytes) {
    throw createAppError("PAYLOAD_TOO_LARGE", "File is too large");
  }

  const { mimeType, extension } = await detectFileType(data, ALLOWED_DIGITAL_FILE_TYPES);
  const sha256 = sha256Of(data);
  const { publicId } = await deps.storage.uploadPrivateFile(data, "digital", extension);
  const oldFile = product.digital?.file ?? null;

  const updated = await Product.findOneAndUpdate(
    { _id: productId, ownerUserId: user.id },
    {
      $set: {
        "digital.file": {
          publicId,
          fileName: cleanFileName(originalName),
          mimeType,
          bytes: data.length,
          sha256,
          uploadedAt: new Date(),
        },
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    await deleteQuietly(deps, "digital file", () => deps.storage.deletePrivateFile(publicId));
    throw notFound("Product not found");
  }

  // buyers of the old version keep their entitlement to "the product", the file
  // behind it is what changed. phase 4 entitlements point at the product.
  if (oldFile) {
    await deleteQuietly(deps, "digital file", () =>
      deps.storage.deletePrivateFile(oldFile.publicId),
    );
  }
  await recordAudit({
    actorId: user.id,
    action: "product.file_uploaded",
    targetType: "Product",
    targetId: productId,
    metadata: { mimeType, bytes: data.length, sha256 },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return toOwnerProduct(updated);
};

// a short-lived signed link to the private file. in phase 3 only the seller can
// get one (to check their upload), buyers get theirs through entitlements later.
export const getDigitalDownloadUrl = async (
  user: AuthUser,
  productId: string,
  deps: MarketplaceDeps,
) => {
  const product = await getOwnedProduct(user.id, productId);
  requireType(product, "DIGITAL");
  const file = product.digital?.file;
  if (!file) throw notFound("No file uploaded yet");

  const expiresAt = new Date(Date.now() + deps.config.storage.downloadUrlTtlSeconds * 1000);
  return {
    url: deps.storage.privateDownloadUrl(file.publicId, expiresAt),
    fileName: file.fileName,
    expiresAt: expiresAt.toISOString(),
  };
};

// ---------- public catalogue ----------

// what every public query starts from: live products of open stores
const LISTED = { status: "PUBLISHED" as const, storeVisible: true };

export const searchProducts = async (query: SearchQuery) => {
  if (
    query.minPrice !== undefined &&
    query.maxPrice !== undefined &&
    query.minPrice > query.maxPrice
  ) {
    throw badRequest("minPrice must not be greater than maxPrice");
  }

  const filter: Record<string, unknown> = { ...LISTED };
  if (query.q) filter.$text = mongoose.trusted({ $search: query.q });
  if (query.type) filter.type = query.type;
  if (query.category) filter.category = query.category;
  if (query.storeId) filter.storeId = query.storeId;
  if (query.currency) filter.currency = query.currency;
  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    filter.pricePaise = mongoose.trusted({
      ...(query.minPrice !== undefined ? { $gte: query.minPrice } : {}),
      ...(query.maxPrice !== undefined ? { $lte: query.maxPrice } : {}),
    });
  }
  if (query.inStock === "true") {
    // digital products and services never run out (bookings are checked per slot)
    filter.$or = [
      { type: mongoose.trusted({ $ne: "PHYSICAL" }) },
      { "physical.variants": mongoose.trusted({ $elemMatch: { available: { $gt: 0 } } }) },
    ];
  }

  const sortBy = query.sort ?? (query.q ? "relevance" : "newest");
  if (sortBy === "relevance" && !query.q)
    throw badRequest("sort=relevance needs a search term (q)");

  // _id as the last sort key keeps pages stable when many products share a price
  const sort: Record<string, unknown> =
    sortBy === "relevance"
      ? { score: { $meta: "textScore" }, _id: -1 }
      : sortBy === "price_asc"
        ? { pricePaise: 1, _id: 1 }
        : sortBy === "price_desc"
          ? { pricePaise: -1, _id: -1 }
          : { createdAt: -1, _id: -1 };

  const projection = query.q ? { score: { $meta: "textScore" } } : {};

  const [products, total] = await Promise.all([
    Product.find(filter, projection)
      .sort(sort as Record<string, 1 | -1>)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Product.countDocuments(filter),
  ]);
  return { products: products.map(toPublicProduct), total };
};

const findListedProduct = async (idOrSlug: string) => {
  const byId = objectIdSchema.safeParse(idOrSlug).success;
  const product = await Product.findOne(
    byId ? { _id: idOrSlug, ...LISTED } : { slug: idOrSlug.toLowerCase(), ...LISTED },
  );
  if (!product) throw notFound("Product not found");
  return product;
};

export const getPublicProduct = async (idOrSlug: string) =>
  toPublicProduct(await findListedProduct(idOrSlug));

export const getServiceSlots = async (idOrSlug: string, from?: Date, to?: Date) => {
  const product = await findListedProduct(idOrSlug);
  requireType(product, "SERVICE");
  const availability = availabilityFor(product);
  if (!availability) throw notFound("Product not found");

  const now = new Date();
  const start = from ?? now;
  const end = to ?? new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
  const maxMs = MARKETPLACE_LIMITS.SLOT_QUERY_DAYS * 24 * 60 * 60 * 1000;
  if (end <= start) throw badRequest("to must be after from");
  if (end.getTime() - start.getTime() > maxMs) {
    throw badRequest(`Ask for at most ${MARKETPLACE_LIMITS.SLOT_QUERY_DAYS} days at a time`);
  }

  // places already taken (held by open checkouts or confirmed)
  const counters = await BookingSlot.find({
    productId: product._id,
    slotStart: mongoose.trusted({ $gte: start, $lt: end }),
  });
  const booked = new Map(counters.map((c) => [c.slotStart.getTime(), c.booked]));

  const slots = generateSlots(availability, start, end, now).map((slot) => ({
    start: slot.start.toISOString(),
    end: slot.end.toISOString(),
    capacity: availability.capacity,
    remaining: Math.max(0, availability.capacity - (booked.get(slot.start.getTime()) ?? 0)),
  }));
  return { timezone: availability.timezone, durationMinutes: availability.durationMinutes, slots };
};

// ---------- admin ----------

export const adminProductsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PRODUCT_STATUSES).optional(),
  storeId: objectIdSchema.optional(),
  type: z.enum(PRODUCT_TYPES).optional(),
});

export const listProductsForAdmin = async (query: z.infer<typeof adminProductsQuerySchema>) => {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.storeId) filter.storeId = query.storeId;
  if (query.type) filter.type = query.type;
  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Product.countDocuments(filter),
  ]);
  return { products: products.map(toOwnerProduct), total };
};

export const moderateProduct = async (
  actor: AuthUser,
  productId: string,
  action: "block" | "unblock",
  reason: string | null,
  meta: RequestMeta,
) => {
  return runInTransaction(async (session) => {
    const updated = await changeStatus({ _id: productId }, action, actor.id, meta, reason, session);
    return toOwnerProduct(updated);
  });
};
