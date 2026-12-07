import express, { Router } from "express";
import { createWebhookController } from "../controllers/webhook.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { WebhookDeps } from "../services/webhook.service.js";

// called by the providers. the body stays raw bytes: the signature is over the
// exact bytes, and parsing then re-serialising json would change them.
// mounted in app.ts BEFORE express.json().
export const webhookIngestRoutes = (deps: WebhookDeps) => {
  const router = Router();
  const controller = createWebhookController(deps);
  router.post(
    "/:provider",
    express.raw({ type: () => true, limit: deps.config.http.bodyLimit }),
    controller.receive,
  );
  return router;
};

// admin: the inbox, failed (DEAD) events and replays
export const webhookEventRoutes = (deps: WebhookDeps) => {
  const router = Router();
  const controller = createWebhookController(deps);
  router.use(requireAuth(deps.config), requirePermission("webhooks:manage"));

  router.get("/", controller.list);
  router.get("/:id", controller.getOne);
  router.post("/:id/replay", controller.replay);

  return router;
};
