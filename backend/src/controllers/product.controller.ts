import type { Request, Response } from "express";
import { z } from "zod";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  addProductImage,
  addVariant,
  addVariantSchema,
  adminProductsQuerySchema,
  changeMyProductStatus,
  changeStock,
  createProduct,
  createProductSchema,
  getDigitalDownloadUrl,
  getMyProduct,
  getPublicProduct,
  getServiceSlots,
  imageQuerySchema,
  listMyProducts,
  listProductsForAdmin,
  moderateProduct,
  myProductsQuerySchema,
  removeProductImage,
  removeVariant,
  searchProducts,
  searchQuerySchema,
  slotsQuerySchema,
  stockSchema,
  updateProduct,
  updateProductSchema,
  updateVariant,
  updateVariantSchema,
  uploadDigitalFile,
} from "../services/product.service.js";
import { reasonSchema, type MarketplaceDeps } from "../services/store.service.js";
import { badRequest } from "../utils/errors.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { objectIdSchema, validateRequest } from "../utils/validation.js";

const idParams = z.object({ id: objectIdSchema });
const idOrSlugParams = z.object({ idOrSlug: z.string().min(1).max(120) });
const variantParams = z.object({ id: objectIdSchema, sku: z.string().min(1).max(64) });

export const createProductController = (deps: MarketplaceDeps) => {
  // ---------- public ----------

  // GET /products
  const search = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: searchQuerySchema });
    const { products, total } = await searchProducts(query);
    sendSuccess(res, 200, products, paginationMeta(query.page, query.limit, total));
  };

  // GET /products/:idOrSlug
  const getOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idOrSlugParams });
    sendSuccess(res, 200, await getPublicProduct(params.idOrSlug));
  };

  // GET /products/:idOrSlug/slots?from&to
  const slots = async (req: Request, res: Response) => {
    const { params, query } = validateRequest(req, {
      params: idOrSlugParams,
      query: slotsQuerySchema,
    });
    sendSuccess(res, 200, await getServiceSlots(params.idOrSlug, query.from, query.to));
  };

  // ---------- seller ----------

  // POST /products
  const create = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: createProductSchema });
    sendSuccess(res, 201, await createProduct(getAuth(res), body));
  };

  // GET /products/mine
  const mine = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: myProductsQuerySchema });
    const { products, total } = await listMyProducts(getAuth(res).id, query);
    sendSuccess(res, 200, products, paginationMeta(query.page, query.limit, total));
  };

  // GET /products/mine/:id
  const mineOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    sendSuccess(res, 200, await getMyProduct(getAuth(res).id, params.id));
  };

  // PATCH /products/:id
  const update = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, { params: idParams, body: updateProductSchema });
    sendSuccess(res, 200, await updateProduct(getAuth(res), params.id, body));
  };

  // POST /products/:id/publish | unpublish | archive | restore
  const status =
    (action: "publish" | "unpublish" | "archive" | "restore") =>
    async (req: Request, res: Response) => {
      const { params } = validateRequest(req, { params: idParams });
      sendSuccess(
        res,
        200,
        await changeMyProductStatus(getAuth(res), params.id, action, getRequestMeta(req, res)),
      );
    };

  // POST /products/:id/variants
  const createVariant = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, { params: idParams, body: addVariantSchema });
    sendSuccess(res, 201, await addVariant(getAuth(res), params.id, body));
  };

  // PATCH /products/:id/variants/:sku
  const editVariant = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: variantParams,
      body: updateVariantSchema,
    });
    sendSuccess(res, 200, await updateVariant(getAuth(res), params.id, params.sku, body));
  };

  // DELETE /products/:id/variants/:sku
  const deleteVariant = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: variantParams });
    sendSuccess(res, 200, await removeVariant(getAuth(res), params.id, params.sku));
  };

  // PATCH /products/:id/variants/:sku/stock
  const stock = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, { params: variantParams, body: stockSchema });
    sendSuccess(
      res,
      200,
      await changeStock(getAuth(res), params.id, params.sku, body, getRequestMeta(req, res)),
    );
  };

  // POST /products/:id/images (multipart, field "file")
  const addImage = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    if (!req.file) throw badRequest("Missing file");
    sendSuccess(res, 201, await addProductImage(getAuth(res), params.id, req.file.buffer, deps));
  };

  // DELETE /products/:id/images?imageId=...
  const deleteImage = async (req: Request, res: Response) => {
    const { params, query } = validateRequest(req, { params: idParams, query: imageQuerySchema });
    sendSuccess(res, 200, await removeProductImage(getAuth(res), params.id, query.imageId, deps));
  };

  // PUT /products/:id/file (multipart, field "file")
  const uploadFile = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    if (!req.file) throw badRequest("Missing file");
    const product = await uploadDigitalFile(
      getAuth(res),
      params.id,
      req.file.buffer,
      req.file.originalname,
      deps,
      getRequestMeta(req, res),
    );
    sendSuccess(res, 200, product);
  };

  // GET /products/:id/file/download-url
  const downloadUrl = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    res.setHeader("Cache-Control", "no-store");
    sendSuccess(res, 200, await getDigitalDownloadUrl(getAuth(res), params.id, deps));
  };

  // ---------- admin ----------

  // GET /admin/products
  const adminList = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: adminProductsQuerySchema });
    const { products, total } = await listProductsForAdmin(query);
    sendSuccess(res, 200, products, paginationMeta(query.page, query.limit, total));
  };

  // POST /products/:id/block and /unblock
  const block = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, { params: idParams, body: reasonSchema });
    sendSuccess(
      res,
      200,
      await moderateProduct(
        getAuth(res),
        params.id,
        "block",
        body.reason,
        getRequestMeta(req, res),
      ),
    );
  };
  const unblock = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    sendSuccess(
      res,
      200,
      await moderateProduct(getAuth(res), params.id, "unblock", null, getRequestMeta(req, res)),
    );
  };

  return {
    search,
    getOne,
    slots,
    create,
    mine,
    mineOne,
    update,
    status,
    createVariant,
    editVariant,
    deleteVariant,
    stock,
    addImage,
    deleteImage,
    uploadFile,
    downloadUrl,
    adminList,
    block,
    unblock,
  };
};
