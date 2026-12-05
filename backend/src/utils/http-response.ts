import type { ApiSuccess } from "../types/api.js";
import type { Response } from "express";

/** Sends the standard success envelope: `{ success: true, data, meta? }`. */
export const sendSuccess = (
  res: Response,
  statusCode: number,
  data: unknown,
  meta?: unknown,
): void => {
  const body: ApiSuccess<unknown, unknown> =
    meta === undefined ? { success: true, data } : { success: true, data, meta };
  res.status(statusCode).json(body);
};
