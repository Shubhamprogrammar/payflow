import mongoose, { Schema } from "mongoose";

// how many places of one service slot are taken (HELD + CONFIRMED bookings).
// a counter document per slot lets us take a place with one conditional
// update ({ booked < capacity } -> $inc), so a slot is never overbooked even
// when many customers check out at the same moment.
const bookingSlotSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    slotStart: { type: Date, required: true },
    booked: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true, strict: true, collection: "bookingSlots" },
);

bookingSlotSchema.index({ productId: 1, slotStart: 1 }, { unique: true });

export const BookingSlot = mongoose.model("BookingSlot", bookingSlotSchema);
