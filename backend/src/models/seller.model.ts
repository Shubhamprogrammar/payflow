import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { SELLER_BUSINESS_TYPES, SELLER_STATUSES } from "../config/constants.js";

// a seller profile belongs to exactly one user. the user only gets the SELLER
// role after an admin approves this profile.
const sellerSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    businessName: { type: String, required: true, trim: true, maxlength: 120 },
    businessType: { type: String, enum: SELLER_BUSINESS_TYPES, required: true },
    phone: { type: String, required: true, trim: true },
    // ISO 3166-1 alpha-2, e.g. "IN"
    country: { type: String, required: true, uppercase: true, minlength: 2, maxlength: 2 },
    description: { type: String, default: null, maxlength: 1000 },
    status: { type: String, enum: SELLER_STATUSES, required: true, default: "PENDING" },
    rejectionReason: { type: String, default: null, maxlength: 500 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true },
);

// admin review queue: pending sellers, oldest first
sellerSchema.index({ status: 1, createdAt: 1 });

export type SellerDocument = HydratedDocument<InferSchemaType<typeof sellerSchema>>;

export const Seller = mongoose.model("Seller", sellerSchema);

export const toPublicSeller = (seller: SellerDocument) => ({
  id: seller._id.toString(),
  userId: seller.userId.toString(),
  businessName: seller.businessName,
  businessType: seller.businessType,
  phone: seller.phone,
  country: seller.country,
  description: seller.description ?? null,
  status: seller.status,
  rejectionReason: seller.rejectionReason ?? null,
  reviewedAt: seller.reviewedAt ? seller.reviewedAt.toISOString() : null,
  createdAt: seller.createdAt.toISOString(),
});
