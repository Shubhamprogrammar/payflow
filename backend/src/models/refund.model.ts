import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import {
  PAYMENT_PROVIDERS,
  REFUND_KINDS,
  REFUND_REASONS,
  REFUND_STATUSES,
  SUPPORTED_CURRENCIES,
} from "../config/constants.js";

// money going back to a customer. an ORDER refund is part or all of one order;
// the amount is reserved on the order when the refund is asked for, so pending
// and done refunds together can never pass what was paid. a RECOVERY refund
// gives back a provider payment we could not honour (one per payment attempt).
// status moves are conditional updates (see refund.service).
const refundSchema = new Schema(
  {
    kind: { type: String, enum: REFUND_KINDS, required: true, immutable: true },
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment", required: true, immutable: true },
    checkoutId: { type: Schema.Types.ObjectId, ref: "Checkout", required: true, immutable: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    // ORDER refunds only
    orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null, immutable: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", default: null, immutable: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", default: null, immutable: true },
    // RECOVERY refunds only
    attemptId: {
      type: Schema.Types.ObjectId,
      ref: "PaymentAttempt",
      default: null,
      immutable: true,
    },
    provider: { type: String, enum: PAYMENT_PROVIDERS, required: true, immutable: true },
    // the captured provider payment the money goes back to
    providerPaymentId: { type: String, required: true, immutable: true },
    amountPaise: { type: Number, required: true, min: 1, immutable: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, immutable: true },
    reason: { type: String, enum: REFUND_REASONS, required: true, immutable: true },
    note: { type: String, default: null, immutable: true },
    status: { type: String, enum: REFUND_STATUSES, required: true },

    // who asked (null = the system) and who decided
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", default: null, immutable: true },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: null },

    // the provider side
    providerRefundId: { type: String, default: null },
    providerStatus: { type: String, default: null },
    submitAttempts: { type: Number, required: true, default: 0 },
    lastSubmittedAt: { type: Date, default: null },
    lastSyncedAt: { type: Date, default: null },
    lastError: {
      type: new Schema(
        { code: { type: String, default: null }, description: { type: String, default: null } },
        { _id: false },
      ),
      default: null,
    },

    // set when it succeeds (ORDER refunds), for the ledger: the share of the
    // platform's commission and of the gst it holds that goes back, and what the
    // seller gives up (see utils/refund-split)
    commissionReversalPaise: { type: Number, default: null },
    taxReversalPaise: { type: Number, default: null },
    sellerAdjustmentPaise: { type: Number, default: null },
    succeededAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "refunds" },
);

refundSchema.index(
  { providerRefundId: 1 },
  { unique: true, partialFilterExpression: { providerRefundId: { $type: "string" } } },
);
// one recovery refund per captured attempt, even if the job runs twice
refundSchema.index(
  { attemptId: 1 },
  { unique: true, partialFilterExpression: { attemptId: { $type: "objectId" } } },
);
refundSchema.index({ customerId: 1, createdAt: -1 });
refundSchema.index({ sellerId: 1, status: 1, createdAt: -1 });
refundSchema.index({ orderId: 1, createdAt: 1 });
refundSchema.index({ providerPaymentId: 1 });
refundSchema.index({ status: 1, updatedAt: 1 });

export type RefundDocument = HydratedDocument<InferSchemaType<typeof refundSchema>>;

export const Refund = mongoose.model("Refund", refundSchema);
