import { Router } from "express";
import { sendSuccess } from "../../../utils/http-response.js";
import { getLiveness, getReadiness, type HealthDependencies } from "../application/check-health.js";

/**
 * GET /health/live  — liveness probe (process up). Always 200 while the process runs.
 * GET /health/ready — readiness probe. 200 when all dependencies are up, else 503,
 *                     so load balancers stop routing traffic to this instance.
 *
 * Readiness exposes dependency names and error messages. These contain no secrets
 * (probe errors are our own messages or driver connection errors), but if this
 * becomes a concern the route can be restricted to the internal network.
 */
export const createHealthRouter = (dependencies: HealthDependencies): Router => {
  const router = Router();
  const liveness = getLiveness(dependencies);
  const readiness = getReadiness(dependencies);

  router.get("/live", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    sendSuccess(res, 200, liveness());
  });

  router.get("/ready", async (_req, res) => {
    const report = await readiness();
    res.setHeader("Cache-Control", "no-store");
    sendSuccess(res, report.status === "ready" ? 200 : 503, report);
  });

  return router;
};
