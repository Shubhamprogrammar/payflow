import { Router } from "express";
import { createPaymentProviderController } from "../controllers/payment-provider.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { PaymentDeps } from "../services/payment-provider.service.js";

// admin: gateway routing settings and provider health
export const paymentProviderRoutes = (deps: PaymentDeps) => {
  const router = Router();
  const controller = createPaymentProviderController(deps);
  router.use(requireAuth(deps.config), requirePermission("payment-providers:manage"));

  router.get("/", controller.list);
  router.get("/routing-preview", controller.routing);
  router.patch("/:provider", controller.update);
  router.post("/:provider/reset-health", controller.resetHealth);

  return router;
};
