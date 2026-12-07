import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import * as controller from "../controllers/coupon.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

export const couponRoutes = (config: AppConfig) => {
  const router = Router();
  router.use(requireAuth(config), requirePermission("coupons:manage-own"));

  router.post("/", controller.create);
  router.get("/mine", controller.mine);
  router.patch("/:id", controller.update);

  return router;
};
