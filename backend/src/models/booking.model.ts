import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { BOOKING_ACTORS, BOOKING_STATUSES } from "../config/constants.js";

// one customer's place in one service slot. HELD during checkout, CONFIRMED
// after payment, RELEASED when the checkout expires or is cancelled. after
// that: CANCELLED (place given back, the line refunded), COMPLETED or NO_SHOW.
// a reschedule moves slotStart/slotEnd; the order line keeps the slot that was
// bought (orders are immutable), history keeps every move.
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
    status: { type: String, enum: BOOKING_STATUSES, required: true, default: "HELD" },
    expiresAt: { type: Date, required: true },
    confirmedAt: { type: Date, default: null },
    releasedAt: { type: Date, default: null },
    releaseReason: { type: String, default: null },
    // the order line this booking is for (null on bookings made before it existed)
    orderItemId: { type: Schema.Types.ObjectId, default: null },
    rescheduleCount: { type: Number, required: true, default: 0, min: 0 },
    history: {
      type: [
        new Schema(
          {
            fromStart: { type: Date, required: true },
            toStart: { type: Date, required: true },
            by: { type: String, enum: BOOKING_ACTORS, required: true },
            at: { type: Date, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: String, enum: [...BOOKING_ACTORS, null], default: null },
    cancelReason: { type: String, default: null },
    // the refund made for the cancelled line, if any money was left to give back
    refundId: { type: Schema.Types.ObjectId, ref: "Refund", default: null },
    completedAt: { type: Date, default: null },
    completedBy: { type: String, enum: [...BOOKING_ACTORS, null], default: null },
    noShowAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true },
);

bookingSchema.index({ checkoutId: 1, productId: 1, slotStart: 1 }, { unique: true });
bookingSchema.index({ productId: 1, slotStart: 1, status: 1 });
bookingSchema.index({ customerId: 1, slotStart: -1 });
bookingSchema.index({ sellerId: 1, slotStart: 1 });
// the auto-complete job: confirmed bookings that ended long ago
bookingSchema.index({ status: 1, slotEnd: 1 });

export type BookingDocument = HydratedDocument<InferSchemaType<typeof bookingSchema>>;

export const Booking = mongoose.model("Booking", bookingSchema);
