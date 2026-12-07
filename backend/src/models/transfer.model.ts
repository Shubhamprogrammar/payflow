import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { PAYOUT_RAILS, SUPPORTED_CURRENCIES, TRANSFER_STATUSES } from "../config/constants.js";

// money to one seller in one batch. status moves are conditional updates (see
// settlement.service and utils/settlement TRANSFER_TRANSITIONS), and each move
// that changes what we owe posts its ledger journal in the same transaction.
const transferSchema = new Schema(
  {
    settlementId: {
      type: Schema.Types.ObjectId,
      ref: "Settlement",
      required: true,
      immutable: true,
    },
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true, immutable: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, immutable: true },
    amountPaise: { type: Number, required: true, min: 1, immutable: true },
    rail: { type: String, enum: PAYOUT_RAILS, required: true, immutable: true },
    // the linked account (RAZORPAY_ROUTE)
    accountId: { type: String, default: null, immutable: true },
    status: { type: String, enum: TRANSFER_STATUSES, required: true },
    // "<sellerId>:<currency>" while the transfer is not finished, null after.
    // unique: two batches can never pay the same seller at the same time.
    openKey: { type: String, default: null },

    providerTransferId: { type: String, default: null },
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
    initiatedAt: { type: Date, default: null },
    processedAt: { type: Date, default: null },
    settledAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    reversedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "transfers" },
);

transferSchema.index(
  { openKey: 1 },
  { unique: true, partialFilterExpression: { openKey: { $type: "string" } } },
);
transferSchema.index(
  { rail: 1, providerTransferId: 1 },
  { unique: true, partialFilterExpression: { providerTransferId: { $type: "string" } } },
);
transferSchema.index({ settlementId: 1 });
transferSchema.index({ sellerId: 1, createdAt: -1 });
transferSchema.index({ status: 1, lastSyncedAt: 1 });
transferSchema.index({ createdAt: -1 });

export type TransferDocument = HydratedDocument<InferSchemaType<typeof transferSchema>>;

export const Transfer = mongoose.model("Transfer", transferSchema);
