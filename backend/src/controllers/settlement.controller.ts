import type { Request, Response } from "express";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  cancelTransfer,
  getSellerPayouts,
  getSettlement,
  getTransfer,
  holdPayouts,
  listMyTransfers,
  listSettlements,
  listTransfers,
  myTransfersQuerySchema,
  payoutAccountSchema,
  payoutHoldSchema,
  previewSettlement,
  releasePayouts,
  runManualSettlement,
  sellerParamsSchema,
  setPayoutAccount,
  settlementListQuerySchema,
  settlementParamsSchema,
  syncTransferNow,
  transferListQuerySchema,
  type SettlementDeps,
} from "../services/settlement.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createSettlementController = (deps: SettlementDeps) => {
  // ---------- seller ----------

  // GET /settlements/mine: my payouts
  const mine = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: myTransfersQuerySchema });
    const { transfers, total } = await listMyTransfers(getAuth(res), query);
    sendSuccess(res, 200, transfers, paginationMeta(query.page, query.limit, total));
  };

  // ---------- admin: batches ----------

  // GET /settlements/preview: what a batch made now would pay
  const preview = async (_req: Request, res: Response) => {
    sendSuccess(res, 200, await previewSettlement(deps));
  };

  // POST /settlements: make a batch now and send it
  const create = async (req: Request, res: Response) => {
    sendSuccess(res, 201, await runManualSettlement(getAuth(res), getRequestMeta(req, res), deps));
  };

  // GET /settlements
  const list = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: settlementListQuerySchema });
    const { settlements, total } = await listSettlements(query);
    sendSuccess(res, 200, settlements, paginationMeta(query.page, query.limit, total));
  };

  // GET /settlements/:id (with its transfers)
  const getOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: settlementParamsSchema });
    sendSuccess(res, 200, await getSettlement(params.id));
  };

  // ---------- admin: transfers ----------

  // GET /settlements/transfers
  const transfers = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: transferListQuerySchema });
    const { transfers: rows, total } = await listTransfers(query);
    sendSuccess(res, 200, rows, paginationMeta(query.page, query.limit, total));
  };

  // GET /settlements/transfers/:id
  const transfer = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: settlementParamsSchema });
    sendSuccess(res, 200, await getTransfer(params.id));
  };

  // POST /settlements/transfers/:id/sync: ask the rail now
  const sync = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: settlementParamsSchema });
    sendSuccess(res, 200, await syncTransferNow(params.id, deps));
  };

  // POST /settlements/transfers/:id/cancel (only before it is sent)
  const cancel = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: settlementParamsSchema });
    sendSuccess(res, 200, await cancelTransfer(getAuth(res), params.id, getRequestMeta(req, res)));
  };

  // ---------- admin: sellers ----------

  // GET /settlements/sellers/:sellerId
  const seller = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: sellerParamsSchema });
    sendSuccess(res, 200, await getSellerPayouts(params.sellerId, deps));
  };

  // PUT /settlements/sellers/:sellerId/payout-account
  const account = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: sellerParamsSchema,
      body: payoutAccountSchema,
    });
    sendSuccess(
      res,
      200,
      await setPayoutAccount(getAuth(res), params.sellerId, body, getRequestMeta(req, res), deps),
    );
  };

  // POST /settlements/sellers/:sellerId/hold
  const hold = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: sellerParamsSchema,
      body: payoutHoldSchema,
    });
    sendSuccess(
      res,
      200,
      await holdPayouts(getAuth(res), params.sellerId, body, getRequestMeta(req, res), deps),
    );
  };

  // POST /settlements/sellers/:sellerId/release
  const release = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: sellerParamsSchema });
    sendSuccess(
      res,
      200,
      await releasePayouts(getAuth(res), params.sellerId, getRequestMeta(req, res), deps),
    );
  };

  return {
    mine,
    preview,
    create,
    list,
    getOne,
    transfers,
    transfer,
    sync,
    cancel,
    seller,
    account,
    hold,
    release,
  };
};
