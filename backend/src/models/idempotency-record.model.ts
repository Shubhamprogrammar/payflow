import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";

// one Idempotency-Key a user sent to one endpoint, with the answer we gave.
// the unique index is the lock: only one request can create the record, so only
// one runs the operation. records are deleted by mongodb after expiresAt (ttl index).
const idempotencyRecordSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    // which operation, e.g. "payments.start"
    scope: { type: String, required: true, immutable: true },
    key: { type: String, required: true, immutable: true },
    // sha-256 of the request (params + body): the same key with another request is refused
    requestHash: { type: String, required: true, immutable: true },
    status: { type: String, enum: ["IN_PROGRESS", "COMPLETED"], required: true },
    // while IN_PROGRESS: if the server dies, another request may take over after this
    lockedUntil: { type: Date, required: true },
    responseStatus: { type: Number, default: null },
    responseBody: { type: Schema.Types.Mixed, default: null },
    completedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, strict: true, collection: "idempotencyRecords" },
);

idempotencyRecordSchema.index({ userId: 1, scope: 1, key: 1 }, { unique: true });
// retention: mongodb removes a record once expiresAt has passed
idempotencyRecordSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type IdempotencyRecordDocument = HydratedDocument<
  InferSchemaType<typeof idempotencyRecordSchema>
>;

export const IdempotencyRecord = mongoose.model("IdempotencyRecord", idempotencyRecordSchema);
