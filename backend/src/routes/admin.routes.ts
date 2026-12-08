import { Router } from "express";
import * as controller from "../controllers/admin.controller.js";
import { createProductController } from "../controllers/product.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { MarketplaceDeps } from "../services/store.service.js";
import type { QueueStats } from "../services/system.service.js";

export const adminRoutes = (deps: MarketplaceDeps, queueStats?: QueueStats) => {
  const router = Router();
  const products = createProductController(deps);
  router.use(requireAuth(deps.config));

  router.get("/audit-logs", requirePermission("audit-logs:read"), controller.auditLogs);
  // every product in any status (the public catalogue only shows published ones)
  router.get("/products", requirePermission("catalog:moderate"), products.adminList);
  router.get(
    "/system-status",
    requirePermission("system:monitor"),
    controller.systemStatus(queueStats),
  );

  return router;
};
