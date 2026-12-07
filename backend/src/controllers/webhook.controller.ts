import type { Request, Response } from "express";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  getWebhookEvent,
  listWebhookEvents,
  receiveWebhook,
  replayWebhookEvent,
  webhookEventParamsSchema,
  webhookEventsQuerySchema,
  webhookProviderParamsSchema,
  type WebhookDeps,
} from "../services/webhook.service.js";
import { badRequest } from "../utils/errors.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createWebhookController = (deps: WebhookDeps) => {
  // POST /webhooks/:provider (raw body, called by razorpay or stripe)
  const receive = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: webhookProviderParamsSchema });
    // express.raw gives a Buffer; anything else means no body was sent
    if (!Buffer.isBuffer(req.body)) throw badRequest("Webhook body is missing");
    sendSuccess(
      res,
      200,
      await receiveWebhook(params.provider, req.body, (name) => req.get(name), deps),
    );
  };

  // GET /webhook-events
  const list = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: webhookEventsQuerySchema });
    const { events, total } = await listWebhookEvents(query);
    sendSuccess(res, 200, events, paginationMeta(query.page, query.limit, total));
  };

  // GET /webhook-events/:id
  const getOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: webhookEventParamsSchema });
    sendSuccess(res, 200, await getWebhookEvent(params.id));
  };

  // POST /webhook-events/:id/replay
  const replay = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: webhookEventParamsSchema });
    sendSuccess(
      res,
      200,
      await replayWebhookEvent(getAuth(res), params.id, getRequestMeta(req, res), deps),
    );
  };

  return { receive, list, getOne, replay };
};
