import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import * as controller from "../controllers/order.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

export const orderRoutes = (config: AppConfig) => {
  const router = Router();
  router.use(requireAuth(config));

  // buyer
  router.get("/mine", requirePermission("orders:read-own"), controller.mine);
  router.get("/mine/:id", requirePermission("orders:read-own"), controller.myOne);
  // seller (orders of their stores)
  router.get("/selling", requirePermission("orders:sell"), controller.selling);
  router.get("/selling/:id", requirePermission("orders:sell"), controller.sellingOne);
  // admin (after the fixed paths above, so "/mine" is never read as an id)
  router.get("/", requirePermission("orders:read-all"), controller.list);
  router.get("/:id", requirePermission("orders:read-all"), controller.getOne);

  return router;
};
