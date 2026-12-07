import { Router } from "express";
import { createProductController } from "../controllers/product.controller.js";
import { createStoreController } from "../controllers/store.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { uploadSingleFile } from "../middlewares/upload.middleware.js";
import type { MarketplaceDeps } from "../services/store.service.js";

// multipart/form-data endpoints. app.ts mounts this BEFORE the json-only
// middleware. auth runs before the body is read, so anonymous users cannot make
// us buffer files at all.
export const uploadRoutes = (deps: MarketplaceDeps) => {
  const router = Router();
  const stores = createStoreController(deps);
  const products = createProductController(deps);
  const loggedIn = requireAuth(deps.config);
  const { imageMaxBytes, fileMaxBytes } = deps.config.storage;

  router.post(
    "/stores/:id/logo",
    loggedIn,
    requirePermission("stores:manage-own"),
    uploadSingleFile("file", imageMaxBytes),
    stores.logo,
  );
  router.post(
    "/products/:id/images",
    loggedIn,
    requirePermission("products:manage-own"),
    uploadSingleFile("file", imageMaxBytes),
    products.addImage,
  );
  router.put(
    "/products/:id/file",
    loggedIn,
    requirePermission("products:manage-own"),
    uploadSingleFile("file", fileMaxBytes),
    products.uploadFile,
  );

  return router;
};
