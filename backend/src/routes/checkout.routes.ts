import { Router } from "express";
import { createCheckoutController } from "../controllers/checkout.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { idempotency } from "../middlewares/idempotency.middleware.js";
import type { CheckoutDeps } from "../services/checkout.service.js";

export const checkoutRoutes = (deps: CheckoutDeps) => {
  const router = Router();
  const controller = createCheckoutController(deps);
  router.use(requireAuth(deps.config), requirePermission("checkout:use"));

  router.post("/preview", controller.preview);
  // optional here: a double submit is already harmless (one open checkout per user)
  router.post("/", idempotency("checkout.create", deps), controller.create);
  router.get("/current", controller.current);
  router.get("/:id", controller.getOne);
  router.post("/:id/cancel", controller.cancel);

  return router;
};
