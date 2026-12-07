import mongoose, { Schema, type InferSchemaType } from "mongoose";
import { JOURNAL_KINDS, SUPPORTED_CURRENCIES } from "../config/constants.js";
import { appendOnly } from "./append-only.js";

// one balanced posting: its lines are the ledgerEntries with this journalId,
// written in the same transaction. never changed after it is posted.
const ledgerJournalSchema = new Schema(
  {
    // "<kind>:<source id>": the unique index makes posting the same thing twice
    // impossible, whoever tries and however often
    key: { type: String, required: true, immutable: true },
    kind: { type: String, enum: JOURNAL_KINDS, required: true, immutable: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, immutable: true },
    // debits (= credits)
    totalPaise: { type: Number, required: true, min: 1, immutable: true },
    lineCount: { type: Number, required: true, min: 2, immutable: true },
    description: { type: String, required: true, immutable: true },
    // what it records: Payment, Refund, PaymentAttempt, LedgerJournal (reversal)
    // or Manual. every journal has one.
    sourceType: { type: String, required: true, immutable: true },
    sourceId: { type: String, required: true, immutable: true },
    // the outbox event it came from (system journals)
    eventId: { type: Schema.Types.ObjectId, ref: "OutboxEvent", default: null, immutable: true },
    // the journal this one cancels (REVERSAL only)
    reversalOf: {
      type: Schema.Types.ObjectId,
      ref: "LedgerJournal",
      default: null,
      immutable: true,
    },
    // null = posted by the system
    postedBy: { type: Schema.Types.ObjectId, ref: "User", default: null, immutable: true },
    reason: { type: String, default: null, immutable: true },
    postedAt: { type: Date, required: true, immutable: true },
  },
  { timestamps: false, strict: true, collection: "ledgerJournals" },
);

ledgerJournalSchema.index({ key: 1 }, { unique: true });
// a journal is reversed at most once
ledgerJournalSchema.index(
  { reversalOf: 1 },
  { unique: true, partialFilterExpression: { reversalOf: { $type: "objectId" } } },
);
ledgerJournalSchema.index({ sourceType: 1, sourceId: 1 });
ledgerJournalSchema.index({ kind: 1, postedAt: -1 });
ledgerJournalSchema.index({ postedAt: -1 });
appendOnly(ledgerJournalSchema, "Ledger journal");

export type LedgerJournalRow = InferSchemaType<typeof ledgerJournalSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const LedgerJournal = mongoose.model("LedgerJournal", ledgerJournalSchema);
