import { Router, type RequestHandler } from "express";
import { createAuthController } from "../controllers/auth.controller.js";
import { requireAuth, requireCsrfHeader } from "../middlewares/auth.middleware.js";
import type { AuthDeps } from "../services/auth.service.js";

// authLimiter is a stricter rate limit for the endpoints people try to brute force
export const authRoutes = (deps: AuthDeps, authLimiter: RequestHandler) => {
  const router = Router();
  const controller = createAuthController(deps);
  const loggedIn = requireAuth(deps.config);

  // public
  router.post("/register", authLimiter, controller.register);
  router.post("/login", authLimiter, controller.login);
  router.post("/verify-email", authLimiter, controller.verifyEmail);
  router.post("/forgot-password", authLimiter, controller.forgotPassword);
  router.post("/reset-password", authLimiter, controller.resetPassword);

  // these trust the refresh cookie, so they need the csrf header
  router.post("/refresh", requireCsrfHeader, controller.refresh);
  router.post("/logout", requireCsrfHeader, controller.logout);

  // need a valid access token
  router.get("/me", loggedIn, controller.me);
  router.post("/logout-all", loggedIn, controller.logoutAll);
  router.post("/resend-verification", authLimiter, loggedIn, controller.resendVerification);
  router.post("/change-password", authLimiter, loggedIn, controller.changePassword);

  return router;
};
