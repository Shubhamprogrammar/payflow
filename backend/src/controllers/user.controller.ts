import type { Request, Response } from "express";
import { z } from "zod";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  changeRoleSchema,
  changeUserRole,
  getUserById,
  listUsers,
  listUsersQuerySchema,
  reactivateUser,
  suspendSchema,
  suspendUser,
} from "../services/user.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { objectIdSchema, validateRequest } from "../utils/validation.js";

const idParams = z.object({ id: objectIdSchema });

// GET /users
export const list = async (req: Request, res: Response) => {
  const { query } = validateRequest(req, { query: listUsersQuerySchema });
  const { users, total } = await listUsers(query);
  sendSuccess(res, 200, users, paginationMeta(query.page, query.limit, total));
};

// GET /users/:id
export const getOne = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: idParams });
  sendSuccess(res, 200, await getUserById(params.id));
};

// PATCH /users/:id/role
export const changeRole = async (req: Request, res: Response) => {
  const { params, body } = validateRequest(req, { params: idParams, body: changeRoleSchema });
  const user = await changeUserRole(getAuth(res), params.id, body.role, getRequestMeta(req, res));
  sendSuccess(res, 200, user);
};

// POST /users/:id/suspend
export const suspend = async (req: Request, res: Response) => {
  const { params, body } = validateRequest(req, { params: idParams, body: suspendSchema });
  const user = await suspendUser(getAuth(res), params.id, body.reason, getRequestMeta(req, res));
  sendSuccess(res, 200, user);
};

// POST /users/:id/reactivate
export const reactivate = async (req: Request, res: Response) => {
  const { params } = validateRequest(req, { params: idParams });
  const user = await reactivateUser(getAuth(res), params.id, getRequestMeta(req, res));
  sendSuccess(res, 200, user);
};
