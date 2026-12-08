import type { Request, Response } from "express";
import { getAuth } from "../middlewares/auth.middleware.js";
import {
  getPreferences,
  listMyNotifications,
  markAllRead,
  markRead,
  myNotificationsQuerySchema,
  notificationParamsSchema,
  preferencesSchema,
  unreadCount,
  updatePreferences,
} from "../services/notification.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

// GET /notifications/mine (meta.unread: how many are unread in all)
export const mine = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: myNotificationsQuerySchema });
  const { notifications, total, unread } = await listMyNotifications(getAuth(res), query);
  sendSuccess(res, 200, notifications, {
    ...paginationMeta(query.page, query.limit, total),
    unread,
  });
};

// GET /notifications/mine/unread-count (the bell in the header)
export const unread = async (_req: Request, res: Response) => {
  sendSuccess(res, 200, await unreadCount(getAuth(res)));
};

// POST /notifications/mine/:id/read
export const read = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: notificationParamsSchema });
  sendSuccess(res, 200, await markRead(getAuth(res), params.id));
};

// POST /notifications/mine/read-all
export const readAll = async (_req: Request, res: Response) => {
  sendSuccess(res, 200, await markAllRead(getAuth(res)));
};

// GET /notifications/preferences
export const preferences = async (_req: Request, res: Response) => {
  sendSuccess(res, 200, await getPreferences(getAuth(res)));
};

// PUT /notifications/preferences
export const savePreferences = async (req: Request, res: Response) => {
  const { body } = validateRequest(req, { body: preferencesSchema });
  sendSuccess(res, 200, await updatePreferences(getAuth(res), body));
};
