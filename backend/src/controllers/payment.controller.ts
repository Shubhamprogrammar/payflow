import type { Request, Response } from "express";
import { getAuth } from "../middlewares/auth.middleware.js";
import {
  adminPaymentsQuerySchema,
  getMyPayment,
  getPaymentForAdmin,
  listPayments,
  paymentParamsSchema,
  reconcileMyPayment,
  reconcilePaymentAsAdmin,
  startPayment,
  startPaymentSchema,
  switchPaymentProvider,
  switchProviderSchema,
  verifyPayment,
  verifyPaymentSchema,
  type PaymentDeps,
} from "../services/payment.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createPaymentController = (deps: PaymentDeps) => {
  // POST /payments: the payment for a checkout + what the browser needs to pay
  const start = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: startPaymentSchema });
    sendSuccess(res, 200, await startPayment(getAuth(res), body, deps));
  };

  // POST /payments/mine/:id/switch-provider: pay with another provider instead
  const switchProvider = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: paymentParamsSchema,
      body: switchProviderSchema,
    });
    sendSuccess(res, 200, await switchPaymentProvider(getAuth(res), params.id, body, deps));
  };

  // GET /payments/mine/:id
  const mine = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: paymentParamsSchema });
    sendSuccess(res, 200, await getMyPayment(getAuth(res), params.id));
  };

  // POST /payments/mine/:id/verify: the provider's reply from the browser
  const verify = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: paymentParamsSchema,
      body: verifyPaymentSchema,
    });
    sendSuccess(res, 200, await verifyPayment(getAuth(res), params.id, body, deps));
  };

  // POST /payments/mine/:id/reconcile: "check my payment again"
  const reconcileMine = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: paymentParamsSchema });
    sendSuccess(res, 200, await reconcileMyPayment(getAuth(res), params.id, deps));
  };

  // GET /payments (admin)
  const list = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: adminPaymentsQuerySchema });
    const { payments, total } = await listPayments(query);
    sendSuccess(res, 200, payments, paginationMeta(query.page, query.limit, total));
  };

  // GET /payments/:id (admin, with every try)
  const getOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: paymentParamsSchema });
    sendSuccess(res, 200, await getPaymentForAdmin(params.id));
  };

  // POST /payments/:id/reconcile (admin)
  const reconcile = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: paymentParamsSchema });
    sendSuccess(res, 200, await reconcilePaymentAsAdmin(params.id, deps));
  };

  return { start, switchProvider, mine, verify, reconcileMine, list, getOne, reconcile };
};
