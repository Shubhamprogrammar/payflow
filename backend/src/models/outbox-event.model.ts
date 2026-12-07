import mongoose, { Schema } from "mongoose";

// "something happened" records, written in the SAME transaction as the change
// (checkout created, expired...). a publisher can then deliver them to other
// parts of the system (notifications, ledger) without ever losing one, even if
// the process crashes right after the commit. the publisher comes with the
// first consumer (phase 5+); until then events wait here as PENDING.
const outboxEventSchema = new Schema(
  {
    type: { type: String, required: true },
    aggregateType: { type: String, required: true },
    aggregateId: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ["PENDING", "PUBLISHED"], required: true, default: "PENDING" },
    attempts: { type: Number, required: true, default: 0 },
    publishedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "outboxEvents" },
);

outboxEventSchema.index({ status: 1, createdAt: 1 });
outboxEventSchema.index({ aggregateType: 1, aggregateId: 1, createdAt: 1 });

export const OutboxEvent = mongoose.model("OutboxEvent", outboxEventSchema);
