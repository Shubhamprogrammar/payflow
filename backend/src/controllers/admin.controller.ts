import type { Request, Response } from "express";
import { listAuditLogs, listAuditLogsQuerySchema } from "../services/audit.service.js";
import { getSystemStatus, type QueueStats } from "../services/system.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

// GET /admin/audit-logs
export const auditLogs = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: listAuditLogsQuerySchema });
  const { logs, total } = await listAuditLogs(query);
  sendSuccess(res, 200, logs, paginationMeta(query.page, query.limit, total));
};

// GET /admin/system-status: is money stuck anywhere, are the jobs keeping up
export const systemStatus = (queueStats?: QueueStats) => async (_req: Request, res: Response) => {
  sendSuccess(res, 200, await getSystemStatus(queueStats));
};
