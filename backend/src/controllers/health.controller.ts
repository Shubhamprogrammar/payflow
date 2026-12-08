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
  // this url is public: the reason a check failed (hostnames, ip:port) only goes
  // to the log, the response says which dependency is down
  const ready = async (req: Request, res: Response) => {
    const report = await getReadiness(checks, timeoutMs);
    const publicChecks: typeof report.checks = {};
    for (const [name, check] of Object.entries(report.checks)) {
      if (check.error) req.log.warn({ check: name, reason: check.error }, "Readiness check failed");
      publicChecks[name] = { status: check.status, latencyMs: check.latencyMs };
    }
    res.setHeader("Cache-Control", "no-store");
    sendSuccess(res, report.status === "ready" ? 200 : 503, { ...report, checks: publicChecks });
  };

  return { live, ready };
};
