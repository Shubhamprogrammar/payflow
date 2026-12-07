import mongoose, { Schema, type InferSchemaType } from "mongoose";
import {
  JOURNAL_KINDS,
  LEDGER_ACCOUNT_CODES,
  LEDGER_ACCOUNT_TYPES,
  LEDGER_SIDES,
  SUPPORTED_CURRENCIES,
} from "../config/constants.js";
import { appendOnly } from "./append-only.js";

// one line of a journal. account code, type, currency and kind are copied from
// the account and journal so reports need no joins. never changed.
const ledgerEntrySchema = new Schema(
  {
    journalId: {
      type: Schema.Types.ObjectId,
      ref: "LedgerJournal",
      required: true,
      immutable: true,
    },
    accountId: {
      type: Schema.Types.ObjectId,
      ref: "LedgerAccount",
      required: true,
      immutable: true,
    },
    accountCode: { type: String, enum: LEDGER_ACCOUNT_CODES, required: true, immutable: true },
    accountType: { type: String, enum: LEDGER_ACCOUNT_TYPES, required: true, immutable: true },
    kind: { type: String, enum: JOURNAL_KINDS, required: true, immutable: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, immutable: true },
    side: { type: String, enum: LEDGER_SIDES, required: true, immutable: true },
    amountPaise: { type: Number, required: true, min: 1, immutable: true },
    // whose order this line is about (also on commission and tax lines)
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", default: null, immutable: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null, immutable: true },
    postedAt: { type: Date, required: true, immutable: true },
  },
  { timestamps: false, strict: true, collection: "ledgerEntries" },
);

ledgerEntrySchema.index({ journalId: 1 });
ledgerEntrySchema.index({ accountId: 1, postedAt: -1 });
ledgerEntrySchema.index({ sellerId: 1, currency: 1, postedAt: -1 });
ledgerEntrySchema.index({ orderId: 1 });
ledgerEntrySchema.index({ accountCode: 1, currency: 1, postedAt: -1 });
appendOnly(ledgerEntrySchema, "Ledger entry");

export type LedgerEntryRow = InferSchemaType<typeof ledgerEntrySchema> & {
  _id: mongoose.Types.ObjectId;
};

export const LedgerEntry = mongoose.model("LedgerEntry", ledgerEntrySchema);
