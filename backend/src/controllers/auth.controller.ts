import type { Request, Response } from "express";
import { REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from "../config/constants.js";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  changePassword,
  changePasswordSchema,
  forgotPasswordSchema,
  getCurrentUser,
  loginSchema,
  loginUser,
  logoutAllSessions,
  logoutSession,
  refreshSession,
  registerSchema,
  registerUser,
  requestPasswordReset,
  resendVerificationEmail,
  resetPassword,
  resetPasswordSchema,
  tokenSchema,
  verifyEmail,
  type AuthDeps,
  type IssuedTokens,
} from "../services/auth.service.js";
import { unauthorized } from "../utils/errors.js";
import { sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

export const createAuthController = (deps: AuthDeps) => {
  const { auth } = deps.config;

  const cookieOptions = {
    httpOnly: true,
    secure: auth.cookieSecure,
    sameSite: auth.cookieSameSite,
    path: REFRESH_COOKIE_PATH,
  };

  // the refresh token only ever travels in the httpOnly cookie (javascript cannot
  // read it). the access token goes in the body and the frontend keeps it in memory.
  const sendTokens = (res: Response, status: number, user: unknown, tokens: IssuedTokens) => {
    res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
      ...cookieOptions,
      expires: tokens.refreshTokenExpiresAt,
    });
    res.setHeader("Cache-Control", "no-store");
    sendSuccess(res, status, {
      user,
      accessToken: tokens.accessToken,
      accessTokenExpiresIn: tokens.accessTokenExpiresIn,
    });
  };

  const clearRefreshCookie = (res: Response) => {
    res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions);
  };

  const readRefreshCookie = (req: Request) => {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const value = cookies?.[REFRESH_COOKIE_NAME];
    return typeof value === "string" && value !== "" ? value : undefined;
  };

  // POST /auth/register
  const register = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: registerSchema });
    const { user, tokens } = await registerUser(body, getRequestMeta(req, res), deps);
    sendTokens(res, 201, user, tokens);
  };

  // POST /auth/login
  const login = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: loginSchema });
    const { user, tokens } = await loginUser(body, getRequestMeta(req, res), deps);
    sendTokens(res, 200, user, tokens);
  };

  // POST /auth/refresh (cookie + csrf header)
  const refresh = async (req: Request, res: Response) => {
    const token = readRefreshCookie(req);
    if (!token) throw unauthorized("Missing refresh token");
    try {
      const { user, tokens } = await refreshSession(token, getRequestMeta(req, res), deps);
      sendTokens(res, 200, user, tokens);
    } catch (error) {
      // a dead refresh token is useless, remove it from the browser
      clearRefreshCookie(res);
      throw error;
    }
  };

  // POST /auth/logout (cookie + csrf header). works even with an expired access token.
  const logout = async (req: Request, res: Response) => {
    await logoutSession(readRefreshCookie(req));
    clearRefreshCookie(res);
    sendSuccess(res, 200, { loggedOut: true });
  };

  // POST /auth/logout-all
  const logoutAll = async (req: Request, res: Response) => {
    await logoutAllSessions(getAuth(res).id, getRequestMeta(req, res));
    clearRefreshCookie(res);
    sendSuccess(res, 200, { loggedOut: true });
  };

  // GET /auth/me
  const me = async (_req: Request, res: Response) => {
    const user = await getCurrentUser(getAuth(res).id);
    sendSuccess(res, 200, user);
  };

  // POST /auth/verify-email
  const verifyEmailHandler = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: tokenSchema });
    const user = await verifyEmail(body.token, getRequestMeta(req, res));
    sendSuccess(res, 200, user);
  };

  // POST /auth/resend-verification
  const resendVerification = async (_req: Request, res: Response) => {
    await resendVerificationEmail(getAuth(res).id, deps);
    sendSuccess(res, 202, { sent: true });
  };

  // POST /auth/forgot-password -> always 202, see requestPasswordReset
  const forgotPassword = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: forgotPasswordSchema });
    await requestPasswordReset(body.email, deps);
    sendSuccess(res, 202, {
      message: "If an account exists for this email, a reset link has been sent.",
    });
  };

  // POST /auth/reset-password
  const resetPasswordHandler = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: resetPasswordSchema });
    await resetPassword(body.token, body.password, getRequestMeta(req, res));
    clearRefreshCookie(res);
    sendSuccess(res, 200, { passwordReset: true });
  };

  // POST /auth/change-password
  const changePasswordHandler = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: changePasswordSchema });
    const userId = getAuth(res).id;
    const tokens = await changePassword(
      userId,
      body.currentPassword,
      body.newPassword,
      getRequestMeta(req, res),
      deps,
    );
    sendTokens(res, 200, await getCurrentUser(userId), tokens);
  };

  return {
    register,
    login,
    refresh,
    logout,
    logoutAll,
    me,
    verifyEmail: verifyEmailHandler,
    resendVerification,
    forgotPassword,
    resetPassword: resetPasswordHandler,
    changePassword: changePasswordHandler,
  };
};
