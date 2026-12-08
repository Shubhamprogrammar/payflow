import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { createProductController } from "../controllers/product.controller.js";
import { createStoreController } from "../controllers/store.controller.js";
import { getAuth, requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { uploadSingleFile } from "../middlewares/upload.middleware.js";
import { getOwnedProduct } from "../services/product.service.js";
import { getOwnedStore, type MarketplaceDeps } from "../services/store.service.js";
import { objectIdSchema, validateRequest } from "../utils/validation.js";

// multipart/form-data endpoints. app.ts mounts this BEFORE the json-only
// middleware. auth and ownership run before the body is read, so nobody can make
// us buffer files for a store or product that is not theirs.

const idParams = z.object({ id: objectIdSchema });

// 404 before the upload is read when the store / product is not the caller's
// (the service checks again, this only saves reading the file)
const owns =
  (kind: "store" | "product") => async (req: Request, res: Response, next: NextFunction) => {
    const { params } = validateRequest(req, { params: idParams });
    const userId = getAuth(res).id;
    if (kind === "store") await getOwnedStore(userId, params.id);
    else await getOwnedProduct(userId, params.id);
    next();
  };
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
    owns("store"),
    uploadSingleFile("file", imageMaxBytes),
    stores.logo,
  );
  router.post(
    "/products/:id/images",
    loggedIn,
    requirePermission("products:manage-own"),
    owns("product"),
    uploadSingleFile("file", imageMaxBytes),
    products.addImage,
  );
  router.put(
    "/products/:id/file",
    loggedIn,
    requirePermission("products:manage-own"),
    owns("product"),
    uploadSingleFile("file", fileMaxBytes),
    products.uploadFile,
  );

  return router;
};
