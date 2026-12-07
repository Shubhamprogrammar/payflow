import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { PRODUCT_TYPES, SUPPORTED_CURRENCIES } from "../config/constants.js";

// a cart only remembers WHAT the user wants, never prices. prices are read from
// the products every time the cart is shown, so a stale or tampered price can
// never reach checkout.
const cartItemSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
  type: { type: String, enum: PRODUCT_TYPES, required: true },
  // physical only
  sku: { type: String, default: null },
  // service only: the chosen slot (UTC)
  slotStart: { type: Date, default: null },
  quantity: { type: Number, required: true, min: 1 },
  addedAt: { type: Date, required: true },
});

const cartSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    // one checkout = one currency. null while the cart is empty.
    currency: { type: String, enum: SUPPORTED_CURRENCIES, default: null },
    items: { type: [cartItemSchema], default: [] },
  },
  // two tabs editing the same cart: the second save fails instead of
  // silently overwriting the first (see cart.service)
  { timestamps: true, strict: true, optimisticConcurrency: true },
);

export type CartDocument = HydratedDocument<InferSchemaType<typeof cartSchema>>;

export const Cart = mongoose.model("Cart", cartSchema);
