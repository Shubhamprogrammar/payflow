import { Router } from "express";
import { createRefundController } from "../controllers/refund.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { idempotency } from "../middlewares/idempotency.middleware.js";
import type { PaymentDeps } from "../services/payment-provider.service.js";

export const refundRoutes = (deps: PaymentDeps) => {
  const router = Router();
  const controller = createRefundController(deps);
  router.use(requireAuth(deps.config));

  // customer (their own orders)
  const customer = requirePermission("refunds:request");
  // asking twice by accident must not reserve the amount twice
  router.post(
    "/",
    customer,
    idempotency("refunds.request", deps, { required: true }),
    controller.request,
  );
  router.get("/mine", customer, controller.mine);
  router.get("/mine/:id", customer, controller.mineOne);
  router.post("/mine/:id/cancel", customer, controller.cancel);

  // sellers (their stores' orders) and admins (any order)
  const reviewer = requirePermission("refunds:review");
  router.get("/selling", reviewer, controller.selling);

  // admin. fixed paths before "/:id"
  const admin = requirePermission("refunds:manage");
  router.post(
    "/issue",
    admin,
    idempotency("refunds.issue", deps, { required: true }),
    controller.issue,
  );
  router.get("/", admin, controller.list);
  router.get("/:id", admin, controller.getOne);
  router.post("/:id/approve", reviewer, controller.approve);
  router.post("/:id/reject", reviewer, controller.reject);
  router.post("/:id/retry", admin, controller.retry);
  router.post("/:id/sync", admin, controller.sync);

  return router;
};
