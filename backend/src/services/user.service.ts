import mongoose from "mongoose";
import { z } from "zod";
import { PRIVILEGED_ROLES, USER_STATUSES, type UserRole } from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import { Session } from "../models/session.model.js";
import { toPublicUser, User } from "../models/user.model.js";
import { badRequest, conflict, forbidden, notFound } from "../utils/errors.js";
import { paginationQuerySchema, userRoleSchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";

// ---------- input schemas ----------

export const listUsersQuerySchema = paginationQuerySchema.extend({
  role: userRoleSchema.optional(),
  status: z.enum(USER_STATUSES).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const changeRoleSchema = z.object({ role: userRoleSchema });

export const suspendSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

// ---------- rules ----------

// only a super admin may touch admins or create them. pure so it is easy to test.
export const canManageRole = (actorRole: UserRole, targetRole: UserRole, newRole?: UserRole) => {
  const touchesPrivileged =
    PRIVILEGED_ROLES.includes(targetRole) ||
    (newRole !== undefined && PRIVILEGED_ROLES.includes(newRole));
  if (touchesPrivileged) return actorRole === "SUPER_ADMIN";
  return actorRole === "ADMIN" || actorRole === "SUPER_ADMIN";
};

// escape the text so a search for "a.b" does not mean "a, any char, b"
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const findUserOrThrow = async (userId: string) => {
  const user = await User.findById(userId);
  if (!user) throw notFound("User not found");
  return user;
};

// ---------- admin actions ----------

export const listUsers = async (query: ListUsersQuery) => {
  const filter: Record<string, unknown> = {};
  if (query.role) filter.role = query.role;
  if (query.status) filter.status = query.status;
  if (query.search) {
    // sanitizeFilter is on, so operators we build ourselves must be marked trusted
    const pattern = mongoose.trusted({ $regex: escapeRegex(query.search), $options: "i" });
    filter.$or = [{ email: pattern }, { name: pattern }];
  }

  const [users, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    User.countDocuments(filter),
  ]);

  return { users: users.map(toPublicUser), total };
};

export const getUserById = async (userId: string) => toPublicUser(await findUserOrThrow(userId));

export const changeUserRole = async (
  actor: AuthUser,
  userId: string,
  newRole: UserRole,
  meta: RequestMeta,
) => {
  if (actor.id === userId) throw forbidden("You cannot change your own role");

  const user = await findUserOrThrow(userId);
  const oldRole = user.role;

  // seller role comes with a seller profile, so it only changes through seller approval
  if (newRole === "SELLER" || oldRole === "SELLER") {
    throw badRequest("The seller role is managed through seller approval");
  }
  if (!canManageRole(actor.role, oldRole, newRole)) {
    throw forbidden("Only a super admin can manage administrator roles");
  }
  if (oldRole === newRole) return toPublicUser(user);

  return runInTransaction(async (session) => {
    // only update if nobody changed the role in the meantime
    const updated = await User.findOneAndUpdate(
      { _id: userId, role: oldRole },
      { $set: { role: newRole } },
      { returnDocument: "after", session },
    );
    if (!updated) throw conflict("The user's role was changed by someone else, try again");

    await recordAudit(
      {
        actorId: actor.id,
        action: "user.role_changed",
        targetType: "User",
        targetId: userId,
        metadata: { from: oldRole, to: newRole },
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toPublicUser(updated);
  });
};

export const suspendUser = async (
  actor: AuthUser,
  userId: string,
  reason: string,
  meta: RequestMeta,
) => {
  if (actor.id === userId) throw forbidden("You cannot suspend yourself");

  const user = await findUserOrThrow(userId);
  if (!canManageRole(actor.role, user.role)) {
    throw forbidden("Only a super admin can suspend administrators");
  }

  return runInTransaction(async (session) => {
    const now = new Date();
    const updated = await User.findOneAndUpdate(
      { _id: userId, status: "ACTIVE" },
      // tokensValidAfter kills access tokens, the session update kills refresh tokens
      { $set: { status: "SUSPENDED", tokensValidAfter: now } },
      { returnDocument: "after", session },
    );
    if (!updated) throw conflict("User is already suspended");

    await Session.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: now } },
      { session },
    );
    await recordAudit(
      {
        actorId: actor.id,
        action: "user.suspended",
        targetType: "User",
        targetId: userId,
        metadata: { reason },
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toPublicUser(updated);
  });
};

export const reactivateUser = async (actor: AuthUser, userId: string, meta: RequestMeta) => {
  const user = await findUserOrThrow(userId);
  if (!canManageRole(actor.role, user.role)) {
    throw forbidden("Only a super admin can reactivate administrators");
  }

  return runInTransaction(async (session) => {
    const updated = await User.findOneAndUpdate(
      { _id: userId, status: "SUSPENDED" },
      { $set: { status: "ACTIVE" } },
      { returnDocument: "after", session },
    );
    if (!updated) throw conflict("User is not suspended");

    await recordAudit(
      {
        actorId: actor.id,
        action: "user.reactivated",
        targetType: "User",
        targetId: userId,
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toPublicUser(updated);
  });
};
