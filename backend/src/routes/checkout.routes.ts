import { Router } from "express";
import { createCheckoutController } from "../controllers/checkout.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { CheckoutDeps } from "../services/checkout.service.js";

export const checkoutRoutes = (deps: CheckoutDeps) => {
  const router = Router();
  const controller = createCheckoutController(deps);
  router.use(requireAuth(deps.config), requirePermission("checkout:use"));

  router.post("/preview", controller.preview);
  router.post("/", controller.create);
  router.get("/current", controller.current);
  router.get("/:id", controller.getOne);
  router.post("/:id/cancel", controller.cancel);

  return router;
};
