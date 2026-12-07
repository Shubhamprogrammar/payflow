import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { CHECKOUT_STATUSES, SUPPORTED_CURRENCIES } from "../config/constants.js";
import { shippingAddressSchema, totalsSchema } from "./address.schema.js";

// one customer purchase. it can hold orders from several sellers (one order per
// store) and is paid once (see payment.service). while PENDING_PAYMENT, stock and slots are
// held until expiresAt; then the expiry job releases them.
const checkoutSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: CHECKOUT_STATUSES, required: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    couponCodes: { type: [String], default: [] },
    shippingAddress: { type: shippingAddressSchema, default: null },
    totals: { type: totalsSchema, required: true, immutable: true },
    orderIds: [{ type: Schema.Types.ObjectId, ref: "Order" }],
    expiresAt: { type: Date, required: true },
    closedAt: { type: Date, default: null },
    // phase 5: payment
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment", default: null },
    // set once a provider order exists: from then on only the worker (which
    // checks with the provider first) may expire this checkout
    paymentStartedAt: { type: Date, default: null },
    // the provider payment we are capturing. while set, the checkout cannot be
    // released, so the stock we are charging for cannot be given away.
    capturingProviderPaymentId: { type: String, default: null },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true },
);

// one open checkout per user, enforced by the database. starting a new one
// cancels the old one first (see checkout.service).
checkoutSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { status: "PENDING_PAYMENT" } },
);
checkoutSchema.index({ userId: 1, createdAt: -1 });
// the expiry sweep looks for open checkouts that ran out of time
checkoutSchema.index({ status: 1, expiresAt: 1 });

export type CheckoutDocument = HydratedDocument<InferSchemaType<typeof checkoutSchema>>;

export const Checkout = mongoose.model("Checkout", checkoutSchema);
