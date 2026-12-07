import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { ORDER_STATUSES, PRODUCT_TYPES, SUPPORTED_CURRENCIES } from "../config/constants.js";
import { shippingAddressSchema, totalsSchema } from "./address.schema.js";

// one line of an order: a frozen copy of what was bought and at what price.
// later product edits never change it.
const orderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    type: { type: String, enum: PRODUCT_TYPES, required: true },
    title: { type: String, required: true },
    sku: { type: String, default: null },
    variantTitle: { type: String, default: null },
    slotStart: { type: Date, default: null },
    slotEnd: { type: Date, default: null },
    quantity: { type: Number, required: true, min: 1 },
    unitPricePaise: { type: Number, required: true },
    grossPaise: { type: Number, required: true },
    discountPaise: { type: Number, required: true },
    // what the buyer pays for this line, gst included
    netPaise: { type: Number, required: true },
    taxRateBps: { type: Number, required: true },
    taxablePaise: { type: Number, required: true },
    taxPaise: { type: Number, required: true },
    commissionBps: { type: Number, required: true },
    commissionPaise: { type: Number, required: true },
    shippingPaise: { type: Number, required: true },
  },
  { _id: true },
);

// what one store sold in one checkout. the money fields are immutable: mongoose
// refuses to change them after the order is created.
const orderSchema = new Schema(
  {
    // short id for people ("PF-3F9A1C07B2")
    orderNumber: { type: String, required: true, unique: true, immutable: true },
    checkoutId: { type: Schema.Types.ObjectId, ref: "Checkout", required: true, immutable: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true, immutable: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true, immutable: true },
    storeName: { type: String, required: true, immutable: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, immutable: true },
    status: { type: String, enum: ORDER_STATUSES, required: true },
    items: { type: [orderItemSchema], required: true, immutable: true },
    coupon: {
      type: new Schema(
        { code: { type: String, required: true }, discountPaise: { type: Number, required: true } },
        { _id: false },
      ),
      default: null,
      immutable: true,
    },
    shippingAddress: { type: shippingAddressSchema, default: null, immutable: true },
    totals: { type: totalsSchema, required: true, immutable: true },
    closedAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    // refunds (phase 7): pending + refunded can never pass totals.totalPaise.
    // pending is reserved when a refund is asked for and given back if it is
    // rejected, cancelled or fails.
    refundPendingPaise: { type: Number, required: true, default: 0, min: 0 },
    refundedPaise: { type: Number, required: true, default: 0, min: 0 },
    refundedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true },
);

orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ sellerId: 1, createdAt: -1 });
orderSchema.index({ storeId: 1, status: 1, createdAt: -1 });
orderSchema.index({ checkoutId: 1 });
orderSchema.index({ status: 1, createdAt: -1 });

export type OrderDocument = HydratedDocument<InferSchemaType<typeof orderSchema>>;

export const Order = mongoose.model("Order", orderSchema);
