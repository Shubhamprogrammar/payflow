import type { Request, Response } from "express";
import { getAuth } from "../middlewares/auth.middleware.js";
import {
  cancelCheckout,
  checkoutParamsSchema,
  createCheckout,
  createCheckoutSchema,
  getCheckout,
  getCurrentCheckout,
  previewCheckout,
  previewCheckoutSchema,
  type CheckoutDeps,
} from "../services/checkout.service.js";
import { sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createCheckoutController = (deps: CheckoutDeps) => {
  // POST /checkout/preview: prices the cart, holds nothing
  const preview = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: previewCheckoutSchema });
    sendSuccess(res, 200, await previewCheckout(getAuth(res), body.couponCodes, deps.config));
  };

  // POST /checkout: holds stock and slots, creates the orders
  const create = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: createCheckoutSchema });
    sendSuccess(res, 201, await createCheckout(getAuth(res), body, deps));
  };

  // GET /checkout/current
  const current = async (_req: Request, res: Response) => {
    sendSuccess(res, 200, await getCurrentCheckout(getAuth(res)));
  };

  // GET /checkout/:id
  const getOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: checkoutParamsSchema });
    sendSuccess(res, 200, await getCheckout(getAuth(res), params.id));
  };

  // POST /checkout/:id/cancel
  const cancel = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: checkoutParamsSchema });
    sendSuccess(res, 200, await cancelCheckout(getAuth(res), params.id));
  };

  return { preview, create, current, getOne, cancel };
};
