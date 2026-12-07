import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { HOLD_STATUSES } from "../config/constants.js";

// one customer's place in one service slot. HELD during checkout, CONFIRMED
// after payment (phase 5), RELEASED when the checkout expires or is cancelled.
// cancellation, rescheduling and completion come with fulfilment (later phases).
const bookingSchema = new Schema(
  {
    checkoutId: { type: Schema.Types.ObjectId, ref: "Checkout", required: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    slotStart: { type: Date, required: true },
    slotEnd: { type: Date, required: true },
    status: { type: String, enum: HOLD_STATUSES, required: true, default: "HELD" },
    expiresAt: { type: Date, required: true },
    confirmedAt: { type: Date, default: null },
    releasedAt: { type: Date, default: null },
    releaseReason: { type: String, default: null },
  },
  { timestamps: true, strict: true },
);

bookingSchema.index({ checkoutId: 1, productId: 1, slotStart: 1 }, { unique: true });
bookingSchema.index({ productId: 1, slotStart: 1, status: 1 });
bookingSchema.index({ customerId: 1, slotStart: -1 });
bookingSchema.index({ sellerId: 1, slotStart: 1 });

export type BookingDocument = HydratedDocument<InferSchemaType<typeof bookingSchema>>;

export const Booking = mongoose.model("Booking", bookingSchema);
