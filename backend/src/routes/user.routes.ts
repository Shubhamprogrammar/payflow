import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import * as controller from "../controllers/user.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";

// admin user management. a user's own profile lives at /auth/me.
export const userRoutes = (config: AppConfig) => {
  const router = Router();
  router.use(requireAuth(config));

  router.get("/", requirePermission("users:read"), controller.list);
  router.get("/:id", requirePermission("users:read"), controller.getOne);
  router.patch("/:id/role", requirePermission("users:change-role"), controller.changeRole);
  router.post("/:id/suspend", requirePermission("users:suspend"), controller.suspend);
  router.post("/:id/reactivate", requirePermission("users:suspend"), controller.reactivate);

  return router;
};
