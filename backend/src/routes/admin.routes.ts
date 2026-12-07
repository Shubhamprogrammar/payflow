import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import * as controller from "../controllers/admin.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

export const adminRoutes = (config: AppConfig) => {
  const router = Router();
  router.use(requireAuth(config));

  router.get("/audit-logs", requirePermission("audit-logs:read"), controller.auditLogs);

  return router;
};
