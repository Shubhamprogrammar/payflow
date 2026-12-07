import type { Request, Response } from "express";
import { z } from "zod";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  createCommissionRule,
  createCommissionRuleSchema,
  listCommissionRules,
  listCommissionRulesQuerySchema,
  updateCommissionRule,
  updateCommissionRuleSchema,
} from "../services/commission.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { objectIdSchema, validateRequest } from "../utils/validation.js";

const idParams = z.object({ id: objectIdSchema });

// GET /commissions
export const list = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: listCommissionRulesQuerySchema });
  const { rules, total } = await listCommissionRules(query);
  sendSuccess(res, 200, rules, paginationMeta(query.page, query.limit, total));
};

// POST /commissions
export const create = async (req: Request, res: Response) => {
  const { body } = validateRequest(req, { body: createCommissionRuleSchema });
  sendSuccess(res, 201, await createCommissionRule(getAuth(res), body, getRequestMeta(req, res)));
};

// PATCH /commissions/:id
export const update = async (req: Request, res: Response) => {
  const { params, body } = validateRequest(req, {
    params: idParams,
    body: updateCommissionRuleSchema,
  });
  sendSuccess(
    res,
    200,
    await updateCommissionRule(getAuth(res), params.id, body, getRequestMeta(req, res)),
  );
};
