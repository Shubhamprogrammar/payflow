import mongoose, { Schema } from "mongoose";
import { RECONCILIATION_RUN_STATUSES } from "../config/constants.js";

// one comparison of our records with the providers' for a time window.
// at most one runs at a time (unique partial index on RUNNING).
const reconciliationRunSchema = new Schema(
  {
    from: { type: Date, required: true, immutable: true },
    to: { type: Date, required: true, immutable: true },
    trigger: { type: String, enum: ["SCHEDULED", "MANUAL"], required: true, immutable: true },
    triggeredBy: { type: Schema.Types.ObjectId, ref: "User", default: null, immutable: true },
    status: { type: String, enum: RECONCILIATION_RUN_STATUSES, required: true },
    // records compared per kind, and findings per issue
    checked: { type: Schema.Types.Mixed, default: {} },
    issues: { type: Schema.Types.Mixed, default: {} },
    // providers that could not be asked (the run is then partial).
    // not called "errors": mongoose keeps that name for validation errors
    failures: { type: [String], default: [] },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "reconciliationRuns" },
);

reconciliationRunSchema.index(
  { status: 1 },
  { unique: true, partialFilterExpression: { status: "RUNNING" } },
);
reconciliationRunSchema.index({ createdAt: -1 });

export const ReconciliationRun = mongoose.model("ReconciliationRun", reconciliationRunSchema);
