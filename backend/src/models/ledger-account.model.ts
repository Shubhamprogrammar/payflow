import mongoose, { Schema, type InferSchemaType } from "mongoose";
import {
  LEDGER_ACCOUNT_CODES,
  LEDGER_ACCOUNT_TYPES,
  SUPPORTED_CURRENCIES,
} from "../config/constants.js";
import { appendOnly } from "./append-only.js";

// one account of the chart (config/constants LEDGER_ACCOUNTS) in one currency;
// SELLER_PAYABLE has one per seller. created on first use. there is no stored
// balance: it is always summed from the entries (no hot document every posting
// fights over, and nothing that can drift from the entries).
const ledgerAccountSchema = new Schema(
  {
    code: { type: String, enum: LEDGER_ACCOUNT_CODES, required: true, immutable: true },
    type: { type: String, enum: LEDGER_ACCOUNT_TYPES, required: true, immutable: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, immutable: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", default: null, immutable: true },
    name: { type: String, required: true, immutable: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: true, collection: "ledgerAccounts" },
);

ledgerAccountSchema.index({ code: 1, currency: 1, sellerId: 1 }, { unique: true });
appendOnly(ledgerAccountSchema, "Ledger account");

export type LedgerAccountRow = InferSchemaType<typeof ledgerAccountSchema>;

export const LedgerAccount = mongoose.model("LedgerAccount", ledgerAccountSchema);
