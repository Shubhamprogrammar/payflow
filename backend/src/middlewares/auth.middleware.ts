import type { Request, RequestHandler, Response } from "express";
import { HEADERS, hasPermission, type Permission, type UserRole } from "../config/constants.js";
import type { AppConfig } from "../config/env.js";
import { authenticateAccessToken, type RequestMeta } from "../services/auth.service.js";
import { forbidden, unauthorized } from "../utils/errors.js";

// checks "Authorization: Bearer <access token>" and puts the user on res.locals.auth.
// express 5 sends a rejected promise to the error handler, so no try/catch needed.
export const requireAuth =
  (config: AppConfig): RequestHandler =>
  async (req, res, next) => {
    const header = req.get("authorization") ?? "";
    const [scheme, token] = header.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) {
      throw unauthorized("Missing or malformed Authorization header");
    }
    res.locals.auth = await authenticateAccessToken(token, config);
    next();
  };

// use after requireAuth. lets the request through if the user has ANY of the roles.
export const requireRole =
  (...roles: UserRole[]): RequestHandler =>
  (_req, res, next) => {
    const auth = getAuth(res);
    if (!roles.includes(auth.role)) throw forbidden();
    next();
  };

// use after requireAuth. prefer this over requireRole, see ROLE_PERMISSIONS.
export const requirePermission =
  (permission: Permission): RequestHandler =>
  (_req, res, next) => {
    const auth = getAuth(res);
    if (!hasPermission(auth.role, permission)) throw forbidden();
    next();
  };

// endpoints that trust the refresh cookie need this. a cross-site form or link
// cannot add a custom header, and a cross-site fetch with one is stopped by CORS.
export const requireCsrfHeader: RequestHandler = (req, _res, next) => {
  if (req.get(HEADERS.CSRF) !== "1") {
    throw forbidden(`Missing ${HEADERS.CSRF} header`);
  }
  next();
};

// the logged-in user in a controller. throws if requireAuth did not run, which
// would be a bug in the route setup.
export const getAuth = (res: Response) => {
  const auth = res.locals.auth;
  if (!auth) throw unauthorized();
  return auth;
};

// ip, user agent and request id, saved with sessions and audit logs
export const getRequestMeta = (req: Request, res: Response): RequestMeta => ({
  ip: req.ip ?? null,
  userAgent: req.get("user-agent") ?? null,
  requestId: res.locals.requestId,
});
