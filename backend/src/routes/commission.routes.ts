import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import * as controller from "../controllers/commission.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

export const commissionRoutes = (config: AppConfig) => {
  const router = Router();
  router.use(requireAuth(config), requirePermission("commissions:manage"));

  router.get("/", controller.list);
  router.post("/", controller.create);
  router.patch("/:id", controller.update);

  return router;
};
