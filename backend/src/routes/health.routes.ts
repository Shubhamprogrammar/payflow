import { Router } from "express";
import { createHealthController } from "../controllers/health.controller.js";
import type { HealthChecks } from "../services/health.service.js";

export const healthRoutes = (checks: HealthChecks, timeoutMs: number) => {
  const router = Router();
  const controller = createHealthController(checks, timeoutMs);

  router.get("/live", controller.live);
  router.get("/ready", controller.ready);

  return router;
};
