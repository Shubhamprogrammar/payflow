import type { Request, Response } from "express";
import { getAuth } from "../middlewares/auth.middleware.js";
import {
  addCartItem,
  addCartItemSchema,
  cartItemParamsSchema,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItem,
  updateCartItemSchema,
} from "../services/cart.service.js";
import { sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

// every cart response is the full priced cart, so the frontend can just re-render it

// GET /cart
export const get = async (_req: Request, res: Response) => {
  sendSuccess(res, 200, await getCart(getAuth(res).id));
};

// POST /cart/items
export const addItem = async (req: Request, res: Response) => {
  const { body } = validateRequest(req, { body: addCartItemSchema });
  sendSuccess(res, 200, await addCartItem(getAuth(res), body));
};

// PATCH /cart/items/:itemId
export const updateItem = async (req: Request, res: Response) => {
  const { params, body } = validateRequest(req, {
    params: cartItemParamsSchema,
    body: updateCartItemSchema,
  });
  sendSuccess(res, 200, await updateCartItem(getAuth(res), params.itemId, body.quantity));
};

// DELETE /cart/items/:itemId
export const removeItem = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: cartItemParamsSchema });
  sendSuccess(res, 200, await removeCartItem(getAuth(res), params.itemId));
};

// DELETE /cart
export const clear = async (_req: Request, res: Response) => {
  sendSuccess(res, 200, await clearCart(getAuth(res)));
};
