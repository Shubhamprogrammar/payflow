import mongoose, { Schema } from "mongoose";
import { SUPPORTED_CURRENCIES } from "../config/constants.js";

// a read model of each seller's SELLER_PAYABLE account, kept up to date in the
// same transaction as every posting. the ledger entries are the truth: this
// can always be checked against them and rebuilt (ledger.service).
const sellerBalanceSchema = new Schema(
  {
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    // credits - debits = what we owe the seller now
    balancePaise: { type: Number, required: true, default: 0 },
    creditsPaise: { type: Number, required: true, default: 0 },
    debitsPaise: { type: Number, required: true, default: 0 },
    entryCount: { type: Number, required: true, default: 0 },
    lastPostedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "sellerBalances" },
);

sellerBalanceSchema.index({ sellerId: 1, currency: 1 }, { unique: true });

export const SellerBalance = mongoose.model("SellerBalance", sellerBalanceSchema);
