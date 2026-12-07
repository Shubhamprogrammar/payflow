import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import * as controller from "../controllers/cart.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

export const cartRoutes = (config: AppConfig) => {
  const router = Router();
  router.use(requireAuth(config), requirePermission("cart:use"));

  router.get("/", controller.get);
  router.delete("/", controller.clear);
  router.post("/items", controller.addItem);
  router.patch("/items/:itemId", controller.updateItem);
  router.delete("/items/:itemId", controller.removeItem);

  return router;
};
