import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import {
  PAYMENT_PROVIDERS,
  PAYMENT_STATUSES,
  PROVIDER_ORDER_STATUSES,
  SUPPORTED_CURRENCIES,
} from "../config/constants.js";

// every provider order made for this payment. only the newest is OPEN; when the
// customer switches provider the old one is ABANDONED and never captured.
const providerOrderSchema = new Schema(
  {
    provider: { type: String, enum: PAYMENT_PROVIDERS, required: true },
    orderId: { type: String, required: true },
    status: { type: String, enum: PROVIDER_ORDER_STATUSES, required: true, default: "OPEN" },
    createdAt: { type: Date, required: true },
    abandonedAt: { type: Date, default: null },
  },
  { _id: false },
);

// the money side of one checkout: exactly one payment per checkout (unique
// index). the amount is copied from the checkout and can never change. status
// only moves along PAYMENT_TRANSITIONS (utils/payment-state.ts), always with a
// conditional update, so two workers can never both move it.
const paymentSchema = new Schema(
  {
    checkoutId: { type: Schema.Types.ObjectId, ref: "Checkout", required: true, immutable: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    // the provider of the current order (changes only through a safe switch)
    provider: { type: String, enum: PAYMENT_PROVIDERS, required: true },
    amountPaise: { type: Number, required: true, min: 1, immutable: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, immutable: true },
    status: { type: String, enum: PAYMENT_STATUSES, required: true, default: "CREATED" },
    // the current provider order (razorpay order_..., stripe pi_...)
    providerOrderId: { type: String, default: null },
    providerOrders: { type: [providerOrderSchema], default: [] },
    // stops two "start payment" calls from creating two provider orders
    orderClaimedAt: { type: Date, default: null },
    // the provider payment (pay_...) that was captured
    capturedProviderPaymentId: { type: String, default: null },
    method: { type: String, default: null },
    lastError: {
      type: new Schema(
        { code: { type: String, default: null }, description: { type: String, default: null } },
        { _id: false },
      ),
      default: null,
    },
    authorizedAt: { type: Date, default: null },
    capturedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    lastReconciledAt: { type: Date, default: null },
    // sum of the succeeded ORDER refunds (phase 7)
    refundedPaise: { type: Number, required: true, default: 0, min: 0 },
    refundedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true },
);

paymentSchema.index({ checkoutId: 1 }, { unique: true });
paymentSchema.index(
  { providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: "string" } } },
);
paymentSchema.index({ "providerOrders.orderId": 1 });
paymentSchema.index({ userId: 1, createdAt: -1 });
// the reconcile job looks for captures left unfinished
paymentSchema.index({ status: 1, authorizedAt: 1 });
paymentSchema.index({ status: 1, createdAt: -1 });

export type PaymentDocument = HydratedDocument<InferSchemaType<typeof paymentSchema>>;

export const Payment = mongoose.model("Payment", paymentSchema);
