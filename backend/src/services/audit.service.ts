import type { ClientSession } from "mongoose";
import { z } from "zod";
import { AuditLog } from "../models/audit-log.model.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";

export interface AuditInput {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  requestId?: string | null;
}

// pass `session` when the audit row must be saved together with the change it
// describes (inside runInTransaction), so we never log something that rolled back
export const recordAudit = async (input: AuditInput, session?: ClientSession) => {
  await AuditLog.create(
    [
      {
        actorId: input.actorId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId ?? null,
        metadata: input.metadata ?? {},
        ip: input.ip ?? null,
        requestId: input.requestId ?? null,
      },
    ],
    session ? { session } : {},
  );
};

// ---------- reading (super admin) ----------

export const listAuditLogsQuerySchema = paginationQuerySchema.extend({
  actorId: objectIdSchema.optional(),
  targetId: z.string().trim().min(1).max(64).optional(),
  action: z.string().trim().min(1).max(100).optional(),
});

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;

export const listAuditLogs = async (query: ListAuditLogsQuery) => {
  const filter: Record<string, unknown> = {};
  if (query.actorId) filter.actorId = query.actorId;
  if (query.targetId) filter.targetId = query.targetId;
  if (query.action) filter.action = query.action;

  const [rows, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  const logs = rows.map((row) => ({
    id: row._id.toString(),
    actorId: row.actorId ? row.actorId.toString() : null,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId ?? null,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    ip: row.ip ?? null,
    requestId: row.requestId ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
  return { logs, total };
};
