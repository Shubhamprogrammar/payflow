import type { Request, Response } from "express";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import type { PaymentDeps } from "../services/payment-provider.service.js";
import {
  approveRefund,
  approveRefundSchema,
  cancelMyRefund,
  getMyRefund,
  getRefundForAdmin,
  issueRefund,
  listAllRefunds,
  listMyRefunds,
  listSellingRefunds,
  refundListQuerySchema,
  refundParamsSchema,
  rejectRefund,
  rejectRefundSchema,
  requestRefund,
  requestRefundSchema,
  retryRefund,
  syncRefundNow,
} from "../services/refund.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createRefundController = (deps: PaymentDeps) => {
  // ---------- customer ----------

  // POST /refunds: ask for a refund on one of my orders
  const request = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: requestRefundSchema });
    sendSuccess(res, 201, await requestRefund(getAuth(res), body, deps));
  };

  // GET /refunds/mine
  const mine = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: refundListQuerySchema });
    const { refunds, total } = await listMyRefunds(getAuth(res), query);
    sendSuccess(res, 200, refunds, paginationMeta(query.page, query.limit, total));
  };

  // GET /refunds/mine/:id
  const mineOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: refundParamsSchema });
    sendSuccess(res, 200, await getMyRefund(getAuth(res), params.id));
  };

  // POST /refunds/mine/:id/cancel (only while nobody has decided)
  const cancel = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: refundParamsSchema });
    sendSuccess(res, 200, await cancelMyRefund(getAuth(res), params.id, getRequestMeta(req, res)));
  };

  // ---------- seller and admin ----------

  // GET /refunds/selling: refunds on my stores' orders
  const selling = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: refundListQuerySchema });
    const { refunds, total } = await listSellingRefunds(getAuth(res), query);
    sendSuccess(res, 200, refunds, paginationMeta(query.page, query.limit, total));
  };

  // POST /refunds/:id/approve
  const approve = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: refundParamsSchema,
      body: approveRefundSchema,
    });
    sendSuccess(
      res,
      200,
      await approveRefund(getAuth(res), params.id, body, getRequestMeta(req, res), deps),
    );
  };

  // POST /refunds/:id/reject
  const reject = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: refundParamsSchema,
      body: rejectRefundSchema,
    });
    sendSuccess(
      res,
      200,
      await rejectRefund(getAuth(res), params.id, body, getRequestMeta(req, res)),
    );
  };

  // ---------- admin ----------

  // GET /refunds
  const list = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: refundListQuerySchema });
    const { refunds, total } = await listAllRefunds(query);
    sendSuccess(res, 200, refunds, paginationMeta(query.page, query.limit, total));
  };

  // GET /refunds/:id
  const getOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: refundParamsSchema });
    sendSuccess(res, 200, await getRefundForAdmin(params.id));
  };

  // POST /refunds/issue: refund directly, no request needed
  const issue = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: requestRefundSchema });
    sendSuccess(res, 201, await issueRefund(getAuth(res), body, getRequestMeta(req, res), deps));
  };

  // POST /refunds/:id/retry (FAILED only)
  const retry = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: refundParamsSchema });
    sendSuccess(
      res,
      200,
      await retryRefund(getAuth(res), params.id, getRequestMeta(req, res), deps),
    );
  };

  // POST /refunds/:id/sync: ask the provider now
  const sync = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: refundParamsSchema });
    sendSuccess(res, 200, await syncRefundNow(params.id, deps));
  };

  return {
    request,
    mine,
    mineOne,
    cancel,
    selling,
    approve,
    reject,
    list,
    getOne,
    issue,
    retry,
    sync,
  };
};
