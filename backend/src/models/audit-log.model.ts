import mongoose, { Schema } from "mongoose";

// who did what to whom. rows are only ever inserted: the hooks below block
// updates and deletes through mongoose.
const auditLogSchema = new Schema(
  {
    // null for actions with no logged-in user (e.g. a failed login)
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    action: { type: String, required: true },
    targetType: { type: String, required: true },
    targetId: { type: String, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: null },
    requestId: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: true, collection: "auditLogs" },
);

auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

const blockChange = () => {
  throw new Error("Audit logs cannot be changed or deleted");
};
auditLogSchema.pre(
  ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany"],
  blockChange,
);

export const AuditLog = mongoose.model("AuditLog", auditLogSchema);
