import type { Request, Response } from "express";
import type { AppConfig } from "../config/env.js";
import { getAuth } from "../middlewares/auth.middleware.js";
import {
  analyticsQuerySchema,
  getPlatformAnalytics,
  getSellerAnalytics,
} from "../services/analytics.service.js";
import { sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createAnalyticsController = (config: AppConfig) => {
  // GET /analytics/seller
  const seller = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: analyticsQuerySchema });
    sendSuccess(res, 200, await getSellerAnalytics(getAuth(res), query, config));
  };

  // GET /analytics/platform
  const platform = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: analyticsQuerySchema });
    sendSuccess(res, 200, await getPlatformAnalytics(query, config));
  };

  return { seller, platform };
};
