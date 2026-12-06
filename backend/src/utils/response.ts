import type { Response } from "express";

// every success response looks like { success: true, data, meta? }
export const sendSuccess = (res: Response, statusCode: number, data: unknown, meta?: unknown) => {
  if (meta === undefined) {
    res.status(statusCode).json({ success: true, data });
  } else {
    res.status(statusCode).json({ success: true, data, meta });
  }
};
