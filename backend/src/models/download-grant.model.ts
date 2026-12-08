import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";

// the right to download one digital item of a paid order. created when the
// payment is captured. downloadsUsed only goes up with a conditional update, so
// the seller's download limit holds even with many clicks at once.
const downloadGrantSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, immutable: true },
    orderItemId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true, immutable: true },
    // null = unlimited
    downloadLimit: { type: Number, default: null, immutable: true },
    downloadsUsed: { type: Number, required: true, default: 0, min: 0 },
    lastDownloadedAt: { type: Date, default: null },
    // set when the order is fully refunded: no more downloads
    revokedAt: { type: Date, default: null },
    // from the product's accessDays at payment; null = no time limit
    expiresAt: { type: Date, default: null, immutable: true },
  },
  { timestamps: true, strict: true, collection: "downloadGrants" },
);

downloadGrantSchema.index({ orderItemId: 1 }, { unique: true });
downloadGrantSchema.index({ customerId: 1, createdAt: -1 });

export type DownloadGrantDocument = HydratedDocument<InferSchemaType<typeof downloadGrantSchema>>;

export const DownloadGrant = mongoose.model("DownloadGrant", downloadGrantSchema);
