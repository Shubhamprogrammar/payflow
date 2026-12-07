import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import {
  RECONCILIATION_ISSUES,
  RECONCILIATION_ITEM_STATUSES,
  RECONCILIATION_KINDS,
} from "../config/constants.js";

// one thing that did not match, for an admin to investigate, reprocess and resolve
const reconciliationItemSchema = new Schema(
  {
    runId: {
      type: Schema.Types.ObjectId,
      ref: "ReconciliationRun",
      required: true,
      immutable: true,
    },
    kind: { type: String, enum: RECONCILIATION_KINDS, required: true, immutable: true },
    issue: { type: String, enum: RECONCILIATION_ISSUES, required: true, immutable: true },
    provider: { type: String, required: true, immutable: true },
    // our Payment / Refund / Transfer id, and the provider's id
    internalId: { type: String, default: null, immutable: true },
    providerId: { type: String, default: null, immutable: true },
    internalAmountPaise: { type: Number, default: null, immutable: true },
    providerAmountPaise: { type: Number, default: null, immutable: true },
    internalState: { type: String, default: null, immutable: true },
    providerState: { type: String, default: null, immutable: true },
    currency: { type: String, default: null, immutable: true },
    providerFeePaise: { type: Number, default: null, immutable: true },
    detail: { type: String, required: true, immutable: true },

    status: { type: String, enum: RECONCILIATION_ITEM_STATUSES, required: true, default: "OPEN" },
    reprocessedAt: { type: Date, default: null },
    reprocessResult: { type: String, default: null },
    resolvedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    resolvedAt: { type: Date, default: null },
    note: { type: String, default: null },
  },
  { timestamps: true, strict: true, collection: "reconciliationItems" },
);

reconciliationItemSchema.index({ runId: 1, kind: 1, issue: 1 });
reconciliationItemSchema.index({ status: 1, createdAt: -1 });
reconciliationItemSchema.index({ internalId: 1 });

export type ReconciliationItemDocument = HydratedDocument<
  InferSchemaType<typeof reconciliationItemSchema>
>;

export const ReconciliationItem = mongoose.model("ReconciliationItem", reconciliationItemSchema);
