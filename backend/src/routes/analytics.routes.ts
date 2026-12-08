import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { createAnalyticsController } from "../controllers/analytics.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

export const analyticsRoutes = (config: AppConfig) => {
  const router = Router();
  const controller = createAnalyticsController(config);
  router.use(requireAuth(config));
  // the seller comes from the token: a seller only ever sees their own numbers
  router.get("/seller", requirePermission("analytics:read-own"), controller.seller);
  router.get("/platform", requirePermission("analytics:read-all"), controller.platform);
  return router;
};
