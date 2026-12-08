import type { Request, Response } from "express";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  getRun,
  itemListQuerySchema,
  listItems,
  listRuns,
  reconciliationParamsSchema,
  reprocessItem,
  resolveItem,
  resolveItemSchema,
  runListQuerySchema,
  runReconciliation,
  runWindowSchema,
} from "../services/reconciliation.service.js";
import type { SettlementDeps } from "../services/settlement.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createReconciliationController = (deps: SettlementDeps) => {
  // POST /reconciliation/runs: compare one window now
  const start = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: runWindowSchema });
    sendSuccess(
      res,
      201,
      await runReconciliation(
        body,
        "MANUAL",
        getAuth(res),
        deps,
        new Date(),
        getRequestMeta(req, res),
      ),
    );
  };

  // GET /reconciliation/runs
  const runs = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: runListQuerySchema });
    const { runs: rows, total } = await listRuns(query);
    sendSuccess(res, 200, rows, paginationMeta(query.page, query.limit, total));
  };

  // GET /reconciliation/runs/:id
  const run = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: reconciliationParamsSchema });
    sendSuccess(res, 200, await getRun(params.id));
  };

  // GET /reconciliation/items
  const items = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: itemListQuerySchema });
    const { items: rows, total } = await listItems(query);
    sendSuccess(res, 200, rows, paginationMeta(query.page, query.limit, total));
  };

  // POST /reconciliation/items/:id/reprocess
  const reprocess = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: reconciliationParamsSchema });
    sendSuccess(
      res,
      200,
      await reprocessItem(getAuth(res), params.id, getRequestMeta(req, res), deps),
    );
  };

  // POST /reconciliation/items/:id/resolve
  const resolve = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: reconciliationParamsSchema,
      body: resolveItemSchema,
    });
    sendSuccess(
      res,
      200,
      await resolveItem(getAuth(res), params.id, body, getRequestMeta(req, res)),
    );
  };

  return { start, runs, run, items, reprocess, resolve };
};
