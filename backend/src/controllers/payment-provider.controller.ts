import type { Request, Response } from "express";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  listProviderConfigs,
  previewRouting,
  providerParamsSchema,
  resetProviderHealth,
  routingPreviewQuerySchema,
  updateProviderConfig,
  updateProviderConfigSchema,
  type PaymentDeps,
} from "../services/payment-provider.service.js";
import { sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createPaymentProviderController = (deps: PaymentDeps) => {
  // GET /payment-providers: settings, capabilities and health of every provider
  const list = async (_req: Request, res: Response) => {
    sendSuccess(res, 200, await listProviderConfigs(deps));
  };

  // PATCH /payment-providers/:provider
  const update = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: providerParamsSchema,
      body: updateProviderConfigSchema,
    });
    sendSuccess(
      res,
      200,
      await updateProviderConfig(
        getAuth(res),
        params.provider,
        body,
        getRequestMeta(req, res),
        deps,
      ),
    );
  };

  // POST /payment-providers/:provider/reset-health
  const resetHealth = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: providerParamsSchema });
    sendSuccess(
      res,
      200,
      await resetProviderHealth(getAuth(res), params.provider, getRequestMeta(req, res), deps),
    );
  };

  // GET /payment-providers/routing-preview?currency=INR&country=IN&method=UPI
  const routing = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: routingPreviewQuerySchema });
    sendSuccess(res, 200, await previewRouting(deps, query));
  };

  return { list, update, resetHealth, routing };
};
