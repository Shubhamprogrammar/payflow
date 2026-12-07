import { Router } from "express";
import { createLedgerController } from "../controllers/ledger.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { idempotency } from "../middlewares/idempotency.middleware.js";
import type { PaymentDeps } from "../services/payment-provider.service.js";
import type { SettlementDeps } from "../services/settlement.service.js";

// admins read the books; only a super admin can post to them by hand
export const ledgerRoutes = (deps: PaymentDeps) => {
  const router = Router();
  const controller = createLedgerController();
  router.use(requireAuth(deps.config));

  const reader = requirePermission("ledger:read");
  const adjuster = requirePermission("ledger:adjust");

  router.get("/accounts", reader, controller.accounts);
  router.get("/entries", reader, controller.entries);
  router.get("/trial-balance", reader, controller.trial);
  router.get("/integrity", reader, controller.integrity);
  router.get("/commissions", reader, controller.commissions);
  router.get("/seller-balances/verify", reader, controller.verifyBalances);
  router.post("/seller-balances/rebuild", adjuster, controller.rebuildBalances);
  router.get("/journals", reader, controller.journals);
  // a retried request must not post the money twice
  router.post(
    "/journals",
    adjuster,
    idempotency("ledger.adjust", deps, { required: true }),
    controller.adjust,
  );
  router.get("/journals/:id", reader, controller.journal);
  router.post(
    "/journals/:id/reverse",
    adjuster,
    idempotency("ledger.reverse", deps, { required: true }),
    controller.reverse,
  );

  return router;
};

// a seller's own earnings
export const earningsRoutes = (deps: SettlementDeps) => {
  const router = Router();
  const controller = createLedgerController(deps);
  router.use(requireAuth(deps.config), requirePermission("earnings:read-own"));
  router.get("/", controller.myEarnings);
  router.get("/entries", controller.myEntries);
  return router;
};
