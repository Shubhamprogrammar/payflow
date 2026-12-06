import type { Request, Response } from "express";
import { getLiveness, getReadiness, type HealthChecks } from "../services/health.service.js";
import { sendSuccess } from "../utils/response.js";

export const createHealthController = (checks: HealthChecks, timeoutMs: number) => {
  // GET /health/live -> always 200 while the server is running
  const live = (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    sendSuccess(res, 200, getLiveness());
  };

  // GET /health/ready -> 200 if mongo/redis are up, 503 if not (load balancer stops sending traffic)
  const ready = async (_req: Request, res: Response) => {
    const report = await getReadiness(checks, timeoutMs);
    res.setHeader("Cache-Control", "no-store");
    sendSuccess(res, report.status === "ready" ? 200 : 503, report);
  };

  return { live, ready };
};
