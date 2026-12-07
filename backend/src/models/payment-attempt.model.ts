import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import {
  PAYMENT_ATTEMPT_STATUSES,
  PAYMENT_PROVIDERS,
  SUPPORTED_CURRENCIES,
} from "../config/constants.js";

// one try by the customer at the provider (pay_... on razorpay). a payment can
// have several: a declined card, then a upi payment that works. we keep the
// provider's view of each one, refreshed whenever we verify or reconcile.
const paymentAttemptSchema = new Schema(
  {
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment", required: true, immutable: true },
    checkoutId: { type: Schema.Types.ObjectId, ref: "Checkout", required: true, immutable: true },
    provider: { type: String, enum: PAYMENT_PROVIDERS, required: true, immutable: true },
    providerPaymentId: { type: String, required: true, immutable: true },
    providerOrderId: { type: String, required: true, immutable: true },
    status: { type: String, enum: PAYMENT_ATTEMPT_STATUSES, required: true },
    amountPaise: { type: Number, required: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    method: { type: String, default: null },
    errorCode: { type: String, default: null },
    errorDescription: { type: String, default: null },
    // why we did not capture an authorised try (checkout closed, wrong amount...)
    notCapturedReason: { type: String, default: null },
    // money was taken for a checkout that had already closed: must be refunded (phase 7)
    refundRequired: { type: Boolean, default: false },
    // the RECOVERY refund made for it (phase 7)
    refundId: { type: Schema.Types.ObjectId, ref: "Refund", default: null },
    lastSyncedAt: { type: Date, required: true },
  },
  { timestamps: true, strict: true, collection: "paymentAttempts" },
);

paymentAttemptSchema.index({ providerPaymentId: 1 }, { unique: true });
paymentAttemptSchema.index({ paymentId: 1, createdAt: 1 });
paymentAttemptSchema.index(
  { refundRequired: 1 },
  { partialFilterExpression: { refundRequired: true } },
);

export type PaymentAttemptDocument = HydratedDocument<InferSchemaType<typeof paymentAttemptSchema>>;

export const PaymentAttempt = mongoose.model("PaymentAttempt", paymentAttemptSchema);
