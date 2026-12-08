import mongoose, { Schema } from "mongoose";

// "something happened" records, written in the SAME transaction as the change
// (checkout created, payment captured...). the publisher (jobs/ledger.job) then
// delivers them without ever losing one, even if the process crashes right after
// the commit. today the only consumer is the ledger (services/ledger.service).
const outboxEventSchema = new Schema(
  {
    type: { type: String, required: true },
    aggregateType: { type: String, required: true },
    aggregateId: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ["PENDING", "PUBLISHED"], required: true, default: "PENDING" },
    attempts: { type: Number, required: true, default: 0 },
    publishedAt: { type: Date, default: null },
    // why the last delivery failed (it is tried again on the next run)
    lastError: { type: String, default: null },
    // the notification job's own progress (independent of the ledger's status)
    notifiedAt: { type: Date, default: null },
    notifyAttempts: { type: Number, default: 0 },
    notifyError: { type: String, default: null },
  },
  { timestamps: true, strict: true, collection: "outboxEvents" },
);

outboxEventSchema.index({ status: 1, createdAt: 1 });
outboxEventSchema.index({ notifiedAt: 1, createdAt: 1 });
outboxEventSchema.index({ aggregateType: 1, aggregateId: 1, createdAt: 1 });

export const OutboxEvent = mongoose.model("OutboxEvent", outboxEventSchema);
