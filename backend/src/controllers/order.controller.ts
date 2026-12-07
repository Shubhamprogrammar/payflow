import type { Request, Response } from "express";
import { getAuth } from "../middlewares/auth.middleware.js";
import type { MarketplaceDeps } from "../services/store.service.js";
import {
  adminOrdersQuerySchema,
  getMyDownloadUrl,
  getMyOrder,
  getOrderForAdmin,
  getSellingOrder,
  listAllOrders,
  listMyOrders,
  listSellingOrders,
  myOrdersQuerySchema,
  orderItemParamsSchema,
  orderParamsSchema,
  sellingOrdersQuerySchema,
} from "../services/order.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

// GET /orders/mine (what I bought)
export const mine = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: myOrdersQuerySchema });
  const { orders, total } = await listMyOrders(getAuth(res).id, query);
  sendSuccess(res, 200, orders, paginationMeta(query.page, query.limit, total));
};

// GET /orders/mine/:id
export const myOne = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: orderParamsSchema });
  sendSuccess(res, 200, await getMyOrder(getAuth(res).id, params.id));
};

// GET /orders/selling (what my stores sold)
export const selling = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: sellingOrdersQuerySchema });
  const { orders, total } = await listSellingOrders(getAuth(res).id, query);
  sendSuccess(res, 200, orders, paginationMeta(query.page, query.limit, total));
};

// GET /orders/selling/:id
export const sellingOne = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: orderParamsSchema });
  sendSuccess(res, 200, await getSellingOrder(getAuth(res).id, params.id));
};

// GET /orders (admin)
export const list = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: adminOrdersQuerySchema });
  const { orders, total } = await listAllOrders(query);
  sendSuccess(res, 200, orders, paginationMeta(query.page, query.limit, total));
};

// GET /orders/:id (admin)
export const getOne = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: orderParamsSchema });
  sendSuccess(res, 200, await getOrderForAdmin(params.id));
};

// GET /orders/mine/:id/items/:itemId/download (a paid digital item)
export const createDownloadController =
  (deps: MarketplaceDeps) => async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: orderItemParamsSchema });
    sendSuccess(res, 200, await getMyDownloadUrl(getAuth(res).id, params.id, params.itemId, deps));
  };
