import type { Request, Response } from "express";
import { z } from "zod";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  applyAsSeller,
  approveSeller,
  getMySellerProfile,
  getSellerById,
  listSellers,
  listSellersQuerySchema,
  rejectSeller,
  reactivateSeller,
  rejectSellerSchema,
  sellerApplicationSchema,
  suspendSeller,
  suspendSellerSchema,
} from "../services/seller.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { objectIdSchema, validateRequest } from "../utils/validation.js";

const idParams = z.object({ id: objectIdSchema });

// POST /sellers/apply
export const apply = async (req: Request, res: Response) => {
  const { body } = validateRequest(req, { body: sellerApplicationSchema });
  const seller = await applyAsSeller(getAuth(res), body, getRequestMeta(req, res));
  sendSuccess(res, 201, seller);
};

// GET /sellers/me
export const me = async (_req: Request, res: Response) => {
  sendSuccess(res, 200, await getMySellerProfile(getAuth(res).id));
};

// GET /sellers
export const list = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: listSellersQuerySchema });
  const { sellers, total } = await listSellers(query);
  sendSuccess(res, 200, sellers, paginationMeta(query.page, query.limit, total));
};

// GET /sellers/:id
export const getOne = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: idParams });
  sendSuccess(res, 200, await getSellerById(params.id));
};

// POST /sellers/:id/approve
export const approve = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: idParams });
  const seller = await approveSeller(getAuth(res), params.id, getRequestMeta(req, res));
  sendSuccess(res, 200, seller);
};

// POST /sellers/:id/reject
export const reject = async (req: Request, res: Response) => {
  const { params, body } = validateRequest(req, { params: idParams, body: rejectSellerSchema });
  const seller = await rejectSeller(getAuth(res), params.id, body.reason, getRequestMeta(req, res));
  sendSuccess(res, 200, seller);
};

// POST /sellers/:id/suspend
export const suspend = async (req: Request, res: Response) => {
  const { params, body } = validateRequest(req, { params: idParams, body: suspendSellerSchema });
  const seller = await suspendSeller(
    getAuth(res),
    params.id,
    body.reason,
    getRequestMeta(req, res),
  );
  sendSuccess(res, 200, seller);
};

// POST /sellers/:id/reactivate
export const reactivate = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: idParams });
  sendSuccess(res, 200, await reactivateSeller(getAuth(res), params.id, getRequestMeta(req, res)));
};
