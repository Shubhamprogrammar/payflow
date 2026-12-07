import { Router } from "express";
import * as controller from "../controllers/order.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { MarketplaceDeps } from "../services/store.service.js";

export const orderRoutes = (deps: MarketplaceDeps) => {
  const router = Router();
  router.use(requireAuth(deps.config));

  // buyer
  router.get("/mine", requirePermission("orders:read-own"), controller.mine);
  router.get("/mine/:id", requirePermission("orders:read-own"), controller.myOne);
  router.get(
    "/mine/:id/items/:itemId/download",
    requirePermission("orders:read-own"),
    controller.createDownloadController(deps),
  );
  // seller (orders of their stores)
  router.get("/selling", requirePermission("orders:sell"), controller.selling);
  router.get("/selling/:id", requirePermission("orders:sell"), controller.sellingOne);
  // admin (after the fixed paths above, so "/mine" is never read as an id)
  router.get("/", requirePermission("orders:read-all"), controller.list);
  router.get("/:id", requirePermission("orders:read-all"), controller.getOne);

  return router;
};
