import type { Request, Response } from "express";
import { z } from "zod";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  createCoupon,
  createCouponSchema,
  listMyCoupons,
  myCouponsQuerySchema,
  updateCoupon,
  updateCouponSchema,
} from "../services/coupon.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { objectIdSchema, validateRequest } from "../utils/validation.js";

const idParams = z.object({ id: objectIdSchema });

// POST /coupons
export const create = async (req: Request, res: Response) => {
  const { body } = validateRequest(req, { body: createCouponSchema });
  sendSuccess(res, 201, await createCoupon(getAuth(res), body, getRequestMeta(req, res)));
};

// GET /coupons/mine
export const mine = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: myCouponsQuerySchema });
  const { coupons, total } = await listMyCoupons(getAuth(res).id, query);
  sendSuccess(res, 200, coupons, paginationMeta(query.page, query.limit, total));
};

// PATCH /coupons/:id
export const update = async (req: Request, res: Response) => {
  const { params, body } = validateRequest(req, { params: idParams, body: updateCouponSchema });
  sendSuccess(
    res,
    200,
    await updateCoupon(getAuth(res), params.id, body, getRequestMeta(req, res)),
  );
};
