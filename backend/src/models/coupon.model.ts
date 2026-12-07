import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { COUPON_KINDS, SUPPORTED_CURRENCIES } from "../config/constants.js";

// a discount code made by a seller for one of their stores. it only lowers the
// price of that store's items, never shipping and never other sellers' items.
const couponSchema = new Schema(
  {
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true },
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // what the customer types. unique across the marketplace so a code always
    // means exactly one coupon.
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    kind: { type: String, enum: COUPON_KINDS, required: true },
    // PERCENT: 1000 = 10% off, optionally capped
    percentBps: { type: Number, default: null },
    maxDiscountPaise: { type: Number, default: null },
    // FLAT: this many paise off
    amountPaise: { type: Number, default: null },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    // the store's items must add up to at least this much
    minOrderPaise: { type: Number, required: true, default: 0, min: 0 },
    startsAt: { type: Date, required: true },
    expiresAt: { type: Date, default: null },
    // null = unlimited
    usageLimit: { type: Number, default: null },
    // uses held by open checkouts + paid orders. changed only with conditional
    // $inc (see checkout.service), so it can never pass usageLimit.
    used: { type: Number, required: true, default: 0, min: 0 },
    active: { type: Boolean, required: true, default: true },
  },
  { timestamps: true, strict: true },
);

couponSchema.index({ storeId: 1, createdAt: -1 });
couponSchema.index({ ownerUserId: 1, createdAt: -1 });

export type CouponDocument = HydratedDocument<InferSchemaType<typeof couponSchema>>;

export const Coupon = mongoose.model("Coupon", couponSchema);

export const toCouponResponse = (coupon: CouponDocument) => ({
  id: coupon._id.toString(),
  storeId: coupon.storeId.toString(),
  code: coupon.code,
  kind: coupon.kind,
  percentBps: coupon.percentBps ?? null,
  maxDiscountPaise: coupon.maxDiscountPaise ?? null,
  amountPaise: coupon.amountPaise ?? null,
  currency: coupon.currency,
  minOrderPaise: coupon.minOrderPaise,
  startsAt: coupon.startsAt.toISOString(),
  expiresAt: coupon.expiresAt ? coupon.expiresAt.toISOString() : null,
  usageLimit: coupon.usageLimit ?? null,
  used: coupon.used,
  active: coupon.active,
  createdAt: coupon.createdAt.toISOString(),
});
