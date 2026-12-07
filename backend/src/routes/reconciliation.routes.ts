import { Router } from "express";
import { createReconciliationController } from "../controllers/reconciliation.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { SettlementDeps } from "../services/settlement.service.js";

export const reconciliationRoutes = (deps: SettlementDeps) => {
  const router = Router();
  const controller = createReconciliationController(deps);
  router.use(requireAuth(deps.config), requirePermission("reconciliation:manage"));
  router.post("/runs", controller.start);
  router.get("/runs", controller.runs);
  router.get("/runs/:id", controller.run);
  router.get("/items", controller.items);
  router.post("/items/:id/reprocess", controller.reprocess);
  router.post("/items/:id/resolve", controller.resolve);
  return router;
};
