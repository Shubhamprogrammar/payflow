import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { HOLD_STATUSES } from "../config/constants.js";

// units of one variant held for one checkout. while HELD they are counted in the
// variant's `reserved` (and not in `available`). releasing flips HELD -> RELEASED
// with a conditional update first, so the units are given back exactly once.
const inventoryReservationSchema = new Schema(
  {
    checkoutId: { type: Schema.Types.ObjectId, ref: "Checkout", required: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    sku: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    status: { type: String, enum: HOLD_STATUSES, required: true, default: "HELD" },
    expiresAt: { type: Date, required: true },
    confirmedAt: { type: Date, default: null },
    releasedAt: { type: Date, default: null },
    releaseReason: { type: String, default: null },
  },
  { timestamps: true, strict: true, collection: "inventoryReservations" },
);

// a checkout holds one variant at most once
inventoryReservationSchema.index({ checkoutId: 1, productId: 1, sku: 1 }, { unique: true });
inventoryReservationSchema.index({ productId: 1, sku: 1, status: 1 });

export type InventoryReservationDocument = HydratedDocument<
  InferSchemaType<typeof inventoryReservationSchema>
>;

export const InventoryReservation = mongoose.model(
  "InventoryReservation",
  inventoryReservationSchema,
);
