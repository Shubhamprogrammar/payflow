import { Router } from "express";
import { createStoreController } from "../controllers/store.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { MarketplaceDeps } from "../services/store.service.js";

// logo upload lives in upload.routes.ts (multipart must skip the json parser)
export const storeRoutes = (deps: MarketplaceDeps) => {
  const router = Router();
  const controller = createStoreController(deps);
  const loggedIn = requireAuth(deps.config);
  const seller = [loggedIn, requirePermission("stores:manage-own")];
  const admin = [loggedIn, requirePermission("catalog:moderate")];

  // admin list
  router.get("/", ...admin, controller.list);

  // the seller's own stores. /mine must come before /:slug
  router.get("/mine", ...seller, controller.mine);
  router.post("/", ...seller, controller.create);
  router.patch("/:id", ...seller, controller.update);
  router.post("/:id/open", ...seller, controller.open);
  router.post("/:id/close", ...seller, controller.close);

  // admin moderation
  router.post("/:id/suspend", ...admin, controller.suspend);
  router.post("/:id/reinstate", ...admin, controller.reinstate);

  // public store page
  router.get("/:slug", controller.getBySlug);

  return router;
};
