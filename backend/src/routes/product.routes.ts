import { Router } from "express";
import { createProductController } from "../controllers/product.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { MarketplaceDeps } from "../services/store.service.js";

// image and file uploads live in upload.routes.ts (multipart must skip the json parser)
export const productRoutes = (deps: MarketplaceDeps) => {
  const router = Router();
  const controller = createProductController(deps);
  const loggedIn = requireAuth(deps.config);
  const seller = [loggedIn, requirePermission("products:manage-own")];
  const admin = [loggedIn, requirePermission("catalog:moderate")];

  // public catalogue
  router.get("/", controller.search);

  // the seller's own products. /mine must come before /:idOrSlug
  router.get("/mine", ...seller, controller.mine);
  router.get("/mine/:id", ...seller, controller.mineOne);
  router.post("/", ...seller, controller.create);
  router.patch("/:id", ...seller, controller.update);
  router.post("/:id/publish", ...seller, controller.status("publish"));
  router.post("/:id/unpublish", ...seller, controller.status("unpublish"));
  router.post("/:id/archive", ...seller, controller.status("archive"));
  router.post("/:id/restore", ...seller, controller.status("restore"));
  router.post("/:id/variants", ...seller, controller.createVariant);
  router.patch("/:id/variants/:sku", ...seller, controller.editVariant);
  router.delete("/:id/variants/:sku", ...seller, controller.deleteVariant);
  router.patch("/:id/variants/:sku/stock", ...seller, controller.stock);
  router.delete("/:id/images", ...seller, controller.deleteImage);
  router.get("/:id/file/download-url", ...seller, controller.downloadUrl);

  // admin moderation
  router.post("/:id/block", ...admin, controller.block);
  router.post("/:id/unblock", ...admin, controller.unblock);

  // public product page and service slots
  router.get("/:idOrSlug", controller.getOne);
  router.get("/:idOrSlug/slots", controller.slots);

  return router;
};
