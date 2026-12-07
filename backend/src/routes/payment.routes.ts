import { Router } from "express";
import { createPaymentController } from "../controllers/payment.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { PaymentDeps } from "../services/payment.service.js";

export const paymentRoutes = (deps: PaymentDeps) => {
  const router = Router();
  const controller = createPaymentController(deps);
  router.use(requireAuth(deps.config));

  // customer (their own payments only)
  const payer = requirePermission("checkout:use");
  router.post("/", payer, controller.start);
  router.get("/mine/:id", payer, controller.mine);
  router.post("/mine/:id/verify", payer, controller.verify);
  router.post("/mine/:id/reconcile", payer, controller.reconcileMine);
  // admin (after the fixed paths above, so "mine" is never read as an id)
  router.get("/", requirePermission("payments:read-all"), controller.list);
  router.get("/:id", requirePermission("payments:read-all"), controller.getOne);
  router.post("/:id/reconcile", requirePermission("payments:reconcile"), controller.reconcile);

  return router;
};
