import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import * as controller from "../controllers/notification.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

// every signed-in user's own notifications (the user comes from the token)
export const notificationRoutes = (config: AppConfig) => {
  const router = Router();
  router.use(requireAuth(config), requirePermission("notifications:read-own"));
  router.get("/mine", controller.mine);
  router.get("/mine/unread-count", controller.unread);
  router.post("/mine/read-all", controller.readAll);
  router.post("/mine/:id/read", controller.read);
  router.get("/preferences", controller.preferences);
  router.put("/preferences", controller.savePreferences);
  return router;
};
