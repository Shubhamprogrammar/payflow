import type { Request, Response } from "express";
import { z } from "zod";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  createStore,
  createStoreSchema,
  getPublicStore,
  listMyStores,
  listStores,
  listStoresQuerySchema,
  reasonSchema,
  reinstateStore,
  setStoreOpen,
  suspendStore,
  updateStore,
  updateStoreSchema,
  uploadStoreLogo,
  type MarketplaceDeps,
} from "../services/store.service.js";
import { badRequest } from "../utils/errors.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { objectIdSchema, validateRequest } from "../utils/validation.js";

const idParams = z.object({ id: objectIdSchema });
const slugParams = z.object({ slug: z.string().min(1).max(60) });

export const createStoreController = (deps: MarketplaceDeps) => {
  // POST /stores
  const create = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: createStoreSchema });
    sendSuccess(res, 201, await createStore(getAuth(res), body, getRequestMeta(req, res)));
  };

  // GET /stores/mine
  const mine = async (_req: Request, res: Response) => {
    sendSuccess(res, 200, await listMyStores(getAuth(res).id));
  };

  // PATCH /stores/:id
  const update = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, { params: idParams, body: updateStoreSchema });
    sendSuccess(res, 200, await updateStore(getAuth(res), params.id, body));
  };

  // POST /stores/:id/open and /close
  const open = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    sendSuccess(
      res,
      200,
      await setStoreOpen(getAuth(res), params.id, true, getRequestMeta(req, res)),
    );
  };
  const close = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    sendSuccess(
      res,
      200,
      await setStoreOpen(getAuth(res), params.id, false, getRequestMeta(req, res)),
    );
  };

  // POST /stores/:id/logo (multipart, field "file")
  const logo = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    if (!req.file) throw badRequest("Missing file");
    sendSuccess(res, 200, await uploadStoreLogo(getAuth(res), params.id, req.file.buffer, deps));
  };

  // GET /stores/:slug (public)
  const getBySlug = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: slugParams });
    sendSuccess(res, 200, await getPublicStore(params.slug));
  };

  // GET /stores (admin)
  const list = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: listStoresQuerySchema });
    const { stores, total } = await listStores(query);
    sendSuccess(res, 200, stores, paginationMeta(query.page, query.limit, total));
  };

  // POST /stores/:id/suspend and /reinstate (admin)
  const suspend = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, { params: idParams, body: reasonSchema });
    sendSuccess(
      res,
      200,
      await suspendStore(getAuth(res), params.id, body.reason, getRequestMeta(req, res)),
    );
  };
  const reinstate = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: idParams });
    sendSuccess(res, 200, await reinstateStore(getAuth(res), params.id, getRequestMeta(req, res)));
  };

  return { create, mine, update, open, close, logo, getBySlug, list, suspend, reinstate };
};
