import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import {
  MAX_TAX_RATE_BPS,
  PRODUCT_CATEGORIES,
  PRODUCT_STATUSES,
  PRODUCT_TYPES,
  SERVICE_LOCATIONS,
  SUPPORTED_CURRENCIES,
} from "../config/constants.js";
import { imageSchema } from "./store.model.js";

// money and stock are whole numbers, never decimals
const wholeNumber = (min = 0) => ({
  type: Number,
  required: true,
  min,
  validate: { validator: Number.isInteger, message: "{PATH} must be a whole number" },
});

// one sellable option of a physical product, e.g. "Red / M"
//
// stock rule: available = onHand - reserved, kept true by changing them together
// with $inc. checkout (phase 4) moves units from available to reserved with a
// conditional update ({ available >= qty }), so stock can never go negative.
const variantSchema = new Schema(
  {
    sku: { type: String, required: true, uppercase: true, trim: true },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    options: [
      {
        _id: false,
        name: { type: String, required: true, maxlength: 40 },
        value: { type: String, required: true, maxlength: 60 },
      },
    ],
    pricePaise: wholeNumber(1),
    compareAtPricePaise: { type: Number, default: null },
    onHand: wholeNumber(),
    reserved: wholeNumber(),
    available: wholeNumber(),
    weightGrams: { type: Number, default: null },
  },
  { _id: false },
);

const physicalSchema = new Schema(
  {
    variants: { type: [variantSchema], default: [] },
    shipping: {
      weightGrams: { type: Number, default: null },
      lengthCm: { type: Number, default: null },
      widthCm: { type: Number, default: null },
      heightCm: { type: Number, default: null },
      processingDays: { type: Number, default: 2 },
      // flat charge per order line for now, real shipping rules come with checkout
      chargePaise: { type: Number, default: 0 },
    },
  },
  { _id: false },
);

// the private file a buyer gets. publicId points at cloudinary and is never
// shown to anyone, downloads go through short-lived signed links.
const digitalFileSchema = new Schema(
  {
    publicId: { type: String, required: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    bytes: { type: Number, required: true },
    sha256: { type: String, required: true },
    uploadedAt: { type: Date, required: true },
  },
  { _id: false },
);

const digitalSchema = new Schema(
  {
    pricePaise: wholeNumber(1),
    compareAtPricePaise: { type: Number, default: null },
    file: { type: digitalFileSchema, default: null },
    // null = unlimited
    downloadLimit: { type: Number, default: null },
    // days the buyer keeps access after purchase, null = forever
    accessDays: { type: Number, default: null },
  },
  { _id: false },
);

const serviceSchema = new Schema(
  {
    pricePaise: wholeNumber(1),
    compareAtPricePaise: { type: Number, default: null },
    location: { type: String, enum: SERVICE_LOCATIONS, required: true },
    // availability, see utils/availability.ts
    timezone: { type: String, required: true },
    weekly: [
      {
        _id: false,
        day: { type: Number, required: true, min: 0, max: 6 },
        start: { type: String, required: true },
        end: { type: String, required: true },
      },
    ],
    durationMinutes: wholeNumber(5),
    bufferMinutes: wholeNumber(),
    capacity: wholeNumber(1),
    bookingWindowDays: wholeNumber(1),
    minNoticeMinutes: wholeNumber(),
    blockedDates: { type: [String], default: [] },
  },
  { _id: false },
);

const productSchema = new Schema(
  {
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true },
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // cannot change after creation
    type: { type: String, enum: PRODUCT_TYPES, required: true, immutable: true },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: { type: String, default: "", maxlength: 10_000 },
    category: { type: String, enum: PRODUCT_CATEGORIES, required: true },
    tags: { type: [String], default: [] },
    images: { type: [imageSchema], default: [] },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    // gst included in the price, in basis points (1800 = 18%). checkout uses it
    // to split each line into taxable value + tax.
    taxRateBps: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: MAX_TAX_RATE_BPS,
      validate: { validator: Number.isInteger, message: "{PATH} must be a whole number" },
    },
    status: { type: String, enum: PRODUCT_STATUSES, required: true, default: "DRAFT" },
    blockedReason: { type: String, default: null, maxlength: 500 },
    publishedAt: { type: Date, default: null },
    // lowest price of the product, kept up to date by the service. used to
    // sort and filter the catalogue without looking inside variants.
    pricePaise: wholeNumber(),
    // false when the store is closed/suspended or the seller is suspended.
    // updated together with the store/seller status (see store.service).
    storeVisible: { type: Boolean, required: true, default: true },
    physical: { type: physicalSchema, default: null },
    digital: { type: digitalSchema, default: null },
    service: { type: serviceSchema, default: null },
  },
  { timestamps: true, strict: true },
);

// full-text search. title matters most, then tags, then the description.
productSchema.index(
  { title: "text", tags: "text", description: "text" },
  { weights: { title: 10, tags: 5, description: 1 }, name: "product_text" },
);
// the public catalogue always filters on these two first
productSchema.index({ status: 1, storeVisible: 1, category: 1, pricePaise: 1 });
productSchema.index({ status: 1, storeVisible: 1, createdAt: -1 });
productSchema.index({ storeId: 1, status: 1 });
productSchema.index({ sellerId: 1, createdAt: -1 });
// a seller cannot use the same sku twice (across all their products)
productSchema.index(
  { sellerId: 1, "physical.variants.sku": 1 },
  { unique: true, partialFilterExpression: { "physical.variants.sku": { $exists: true } } },
);

export type ProductDocument = HydratedDocument<InferSchemaType<typeof productSchema>>;

export const Product = mongoose.model("Product", productSchema);

// ---------- what we send back ----------

const common = (product: ProductDocument) => ({
  id: product._id.toString(),
  storeId: product.storeId.toString(),
  type: product.type,
  title: product.title,
  slug: product.slug,
  description: product.description,
  category: product.category,
  tags: product.tags,
  // the image id is already part of its public url, so it is safe to show.
  // sellers pass it to DELETE /products/:id/images?imageId=
  images: product.images.map((image) => ({
    id: image.publicId,
    url: image.url,
    width: image.width,
    height: image.height,
  })),
  currency: product.currency,
  pricePaise: product.pricePaise,
  taxRateBps: product.taxRateBps,
  createdAt: product.createdAt.toISOString(),
});

const serviceDetails = (product: ProductDocument) => {
  const service = product.service;
  if (!service) return null;
  return {
    pricePaise: service.pricePaise,
    compareAtPricePaise: service.compareAtPricePaise ?? null,
    location: service.location,
    timezone: service.timezone,
    weekly: service.weekly.map((w) => ({ day: w.day, start: w.start, end: w.end })),
    durationMinutes: service.durationMinutes,
    bufferMinutes: service.bufferMinutes,
    capacity: service.capacity,
    bookingWindowDays: service.bookingWindowDays,
    minNoticeMinutes: service.minNoticeMinutes,
    blockedDates: service.blockedDates,
  };
};

// public view: no stock internals, no file id
export const toPublicProduct = (product: ProductDocument) => ({
  ...common(product),
  physical: product.physical
    ? {
        variants: product.physical.variants.map((v) => ({
          sku: v.sku,
          title: v.title,
          options: v.options.map((o) => ({ name: o.name, value: o.value })),
          pricePaise: v.pricePaise,
          compareAtPricePaise: v.compareAtPricePaise ?? null,
          available: v.available,
        })),
        shipping: {
          processingDays: product.physical.shipping?.processingDays ?? 2,
          chargePaise: product.physical.shipping?.chargePaise ?? 0,
        },
      }
    : null,
  digital: product.digital
    ? {
        pricePaise: product.digital.pricePaise,
        compareAtPricePaise: product.digital.compareAtPricePaise ?? null,
        fileName: product.digital.file?.fileName ?? null,
        fileType: product.digital.file?.mimeType ?? null,
        fileBytes: product.digital.file?.bytes ?? null,
        downloadLimit: product.digital.downloadLimit ?? null,
        accessDays: product.digital.accessDays ?? null,
      }
    : null,
  service: serviceDetails(product),
});

// the seller's own view: everything except the storage id
export const toOwnerProduct = (product: ProductDocument) => ({
  ...common(product),
  status: product.status,
  blockedReason: product.blockedReason ?? null,
  publishedAt: product.publishedAt ? product.publishedAt.toISOString() : null,
  storeVisible: product.storeVisible,
  physical: product.physical
    ? {
        variants: product.physical.variants.map((v) => ({
          sku: v.sku,
          title: v.title,
          options: v.options.map((o) => ({ name: o.name, value: o.value })),
          pricePaise: v.pricePaise,
          compareAtPricePaise: v.compareAtPricePaise ?? null,
          onHand: v.onHand,
          reserved: v.reserved,
          available: v.available,
          weightGrams: v.weightGrams ?? null,
        })),
        shipping: {
          weightGrams: product.physical.shipping?.weightGrams ?? null,
          lengthCm: product.physical.shipping?.lengthCm ?? null,
          widthCm: product.physical.shipping?.widthCm ?? null,
          heightCm: product.physical.shipping?.heightCm ?? null,
          processingDays: product.physical.shipping?.processingDays ?? 2,
          chargePaise: product.physical.shipping?.chargePaise ?? 0,
        },
      }
    : null,
  digital: product.digital
    ? {
        pricePaise: product.digital.pricePaise,
        compareAtPricePaise: product.digital.compareAtPricePaise ?? null,
        file: product.digital.file
          ? {
              fileName: product.digital.file.fileName,
              mimeType: product.digital.file.mimeType,
              bytes: product.digital.file.bytes,
              sha256: product.digital.file.sha256,
              uploadedAt: product.digital.file.uploadedAt.toISOString(),
            }
          : null,
        downloadLimit: product.digital.downloadLimit ?? null,
        accessDays: product.digital.accessDays ?? null,
      }
    : null,
  service: serviceDetails(product),
  updatedAt: product.updatedAt.toISOString(),
});
