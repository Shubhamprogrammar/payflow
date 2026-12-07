import { Router } from "express";
import { createSettlementController } from "../controllers/settlement.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { idempotency } from "../middlewares/idempotency.middleware.js";
import type { SettlementDeps } from "../services/settlement.service.js";

export const settlementRoutes = (deps: SettlementDeps) => {
  const router = Router();
  const controller = createSettlementController(deps);
  router.use(requireAuth(deps.config));

  // sellers: their own payouts
  router.get("/mine", requirePermission("settlements:read-own"), controller.mine);

  // admins. fixed paths before "/:id"
  const admin = requirePermission("settlements:manage");
  router.get("/preview", admin, controller.preview);
  router.get("/transfers", admin, controller.transfers);
  router.get("/transfers/:id", admin, controller.transfer);
  router.post("/transfers/:id/sync", admin, controller.sync);
  router.post("/transfers/:id/cancel", admin, controller.cancel);
  router.get("/sellers/:sellerId", admin, controller.seller);
  router.put("/sellers/:sellerId/payout-account", admin, controller.account);
  router.post("/sellers/:sellerId/hold", admin, controller.hold);
  router.post("/sellers/:sellerId/release", admin, controller.release);
  router.get("/", admin, controller.list);
  // a double click must not make two batches
  router.post(
    "/",
    admin,
    idempotency("settlements.create", deps, { required: true }),
    controller.create,
  );
  router.get("/:id", admin, controller.getOne);

  return router;
};
