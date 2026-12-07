import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { SETTLEMENT_STATUSES, SUPPORTED_CURRENCIES } from "../config/constants.js";

// one payout batch: a transfer per seller who had enough available (see
// transfers), and the sellers skipped with the reason. created by the weekly job
// or by an admin; the key makes the job's batch for a day exist only once.
const settlementSchema = new Schema(
  {
    // "SCHEDULED:<local date>" or "MANUAL:<id>"
    key: { type: String, required: true, immutable: true },
    trigger: { type: String, enum: ["SCHEDULED", "MANUAL"], required: true, immutable: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null, immutable: true },
    status: { type: String, enum: SETTLEMENT_STATUSES, required: true },
    // the rules it was made with
    minPayoutPaise: { type: Number, required: true, immutable: true },
    holdDays: { type: Number, required: true, immutable: true },
    cutoffAt: { type: Date, required: true, immutable: true },
    totals: {
      type: [
        new Schema(
          {
            currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
            amountPaise: { type: Number, required: true },
            transfers: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
      immutable: true,
    },
    skipped: {
      type: [
        new Schema(
          {
            sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true },
            currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
            reason: { type: String, required: true },
            availablePaise: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
      immutable: true,
    },
    // transfers per status, refreshed as they move
    counts: { type: Schema.Types.Mixed, default: {} },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "settlements" },
);

settlementSchema.index({ key: 1 }, { unique: true });
settlementSchema.index({ createdAt: -1 });
settlementSchema.index({ status: 1, createdAt: -1 });

export type SettlementDocument = HydratedDocument<InferSchemaType<typeof settlementSchema>>;

export const Settlement = mongoose.model("Settlement", settlementSchema);
