import mongoose, { Schema } from "mongoose";
import { SUPPORTED_CURRENCIES } from "../config/constants.js";

// the payout simulator's own records: what a real rail would hold on its side.
// reconciliation compares our transfers with these like with razorpay's.
const simulatedTransferSchema = new Schema(
  {
    // "sim_trf_<our transfer id>"
    providerTransferId: { type: String, required: true },
    // our transfer id: one simulated transfer per transfer, so a re-send is a no-op
    receipt: { type: String, required: true },
    accountId: { type: String, default: null },
    amountPaise: { type: Number, required: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    status: {
      type: String,
      enum: ["PENDING", "PROCESSED", "FAILED", "REVERSED"],
      required: true,
    },
    settled: { type: Boolean, required: true, default: false },
    processedAt: { type: Date, default: null },
    settledAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "simulatedTransfers" },
);

simulatedTransferSchema.index({ receipt: 1 }, { unique: true });
simulatedTransferSchema.index({ providerTransferId: 1 }, { unique: true });
simulatedTransferSchema.index({ createdAt: 1 });

export const SimulatedTransfer = mongoose.model("SimulatedTransfer", simulatedTransferSchema);
