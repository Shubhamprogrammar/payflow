import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import * as controller from "../controllers/seller.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

export const sellerRoutes = (config: AppConfig) => {
  const router = Router();
  router.use(requireAuth(config));

  // the logged-in user's own application. /me must come before /:id
  router.post("/apply", requirePermission("sellers:apply"), controller.apply);
  router.get("/me", controller.me);

  // admin review
  router.get("/", requirePermission("sellers:read"), controller.list);
  router.get("/:id", requirePermission("sellers:read"), controller.getOne);
  router.post("/:id/approve", requirePermission("sellers:review"), controller.approve);
  router.post("/:id/reject", requirePermission("sellers:review"), controller.reject);
  router.post("/:id/suspend", requirePermission("sellers:review"), controller.suspend);
  router.post("/:id/reactivate", requirePermission("sellers:review"), controller.reactivate);

  return router;
};
