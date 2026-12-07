import { createHash, randomBytes, randomUUID } from "node:crypto";
import argon2 from "argon2";
import { errors as joseErrors, jwtVerify, SignJWT } from "jose";
import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import {
  EMAIL_VERIFICATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  type UserRole,
} from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import { AuthToken, type AuthTokenType } from "../models/auth-token.model.js";
import { Session } from "../models/session.model.js";
import { toPublicUser, User, type UserDocument } from "../models/user.model.js";
import {
  badRequest,
  conflict,
  forbidden,
  isDuplicateKeyError,
  notFound,
  unauthorized,
} from "../utils/errors.js";
import { recordAudit } from "./audit.service.js";
import { passwordResetEmail, verificationEmail, type SendEmail } from "./email.service.js";

// what the auth functions need from the outside world. server.ts builds it once,
// tests build their own (with a fake sendEmail).
export interface AuthDeps {
  config: AppConfig;
  logger: Logger;
  sendEmail: SendEmail;
}

// who made the request, saved on sessions and audit logs
export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

// the logged-in user, as the auth middleware puts it on res.locals.auth
export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  emailVerified: boolean;
}

// ---------- input schemas (used by the controller) ----------

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

// long passphrases are fine, argon2 handles any length. 128 stops huge payloads.
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(1).max(100),
});

export const loginSchema = z.object({
  email: emailSchema,
  // no rules on login, a wrong password is just wrong
  password: z.string().min(1).max(128),
});

export const tokenSchema = z.object({ token: z.string().min(20).max(200) });

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

// ---------- passwords ----------

// argon2id with the library defaults (64 MiB memory, 3 passes), which meet the
// OWASP recommendation
export const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id });

export const verifyPassword = async (hash: string, password: string) => {
  try {
    return await argon2.verify(hash, password);
  } catch {
    // a broken hash in the database should look like a wrong password, not a 500
    return false;
  }
};

// when the email does not exist we still run one argon2 verify, so a login for
// an unknown email takes as long as one with a wrong password (no timing leak)
let dummyHash: Promise<string> | undefined;
const burnPasswordCheck = async (password: string) => {
  dummyHash ??= hashPassword(randomUUID());
  await verifyPassword(await dummyHash, password);
};

// ---------- random tokens ----------

// 32 random bytes, safe to put in a url or a cookie
export const generateToken = () => randomBytes(32).toString("base64url");

// we store only this hash. tokens are long and random, so a fast hash is enough
// (no need for argon2 here, nobody can guess 256 random bits)
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// ---------- access tokens (jwt) ----------

const AUDIENCE = "payflow-web";

const jwtKey = (secret: string) => new TextEncoder().encode(secret);

export const signAccessToken = (userId: string, config: AppConfig) =>
  new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(userId)
    .setIssuer(config.auth.jwtIssuer)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${config.auth.accessTokenTtlSeconds}s`)
    .setJti(randomUUID())
    .sign(jwtKey(config.auth.jwtSecret));

// checks the signature, expiry, issuer and audience. returns the user id and
// when the token was issued (seconds), or throws 401.
export const verifyAccessToken = async (token: string, config: AppConfig) => {
  try {
    const { payload } = await jwtVerify(token, jwtKey(config.auth.jwtSecret), {
      algorithms: ["HS256"],
      issuer: config.auth.jwtIssuer,
      audience: AUDIENCE,
      requiredClaims: ["sub", "iat", "exp"],
    });
    return { userId: payload.sub ?? "", issuedAt: payload.iat ?? 0 };
  } catch (error) {
    if (error instanceof joseErrors.JWTExpired) throw unauthorized("Access token expired");
    throw unauthorized("Invalid access token");
  }
};

// used by the auth middleware on every protected request. we load the user from
// the database so a suspension or role change works right away, not after the
// token expires.
export const authenticateAccessToken = async (
  token: string,
  config: AppConfig,
): Promise<AuthUser> => {
  const { userId, issuedAt } = await verifyAccessToken(token, config);
  if (!mongoose.isValidObjectId(userId)) throw unauthorized("Invalid access token");

  const user = await User.findById(userId);
  if (!user) throw unauthorized("Invalid access token");
  if (user.status !== "ACTIVE") throw forbidden("Account is suspended");

  // token was issued before a password change / logout everywhere
  if (user.tokensValidAfter && issuedAt < Math.floor(user.tokensValidAfter.getTime() / 1000)) {
    throw unauthorized("Session has ended, please log in again");
  }

  return {
    id: user._id.toString(),
    email: user.email,
    role: user.role,
    emailVerified: user.emailVerifiedAt !== null,
  };
};

// ---------- sessions (refresh tokens) ----------

// a refresh token that was already swapped can arrive again within this window
// when two browser tabs refresh at the same moment. we reject it but do not
// treat it as theft. after the window, a reused token revokes the whole family.
const REUSE_GRACE_MS = 10_000;

const createSession = async (
  userId: string,
  familyId: string,
  meta: RequestMeta,
  config: AppConfig,
  session?: ClientSession,
) => {
  const refreshToken = generateToken();
  const expiresAt = new Date(Date.now() + config.auth.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
  await Session.create(
    [
      {
        userId,
        familyId,
        tokenHash: hashToken(refreshToken),
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 512) ?? null,
        ip: meta.ip,
      },
    ],
    session ? { session } : {},
  );
  return { refreshToken, refreshTokenExpiresAt: expiresAt };
};

// access token + refresh token. a new familyId means a new login.
const issueTokens = async (
  userId: string,
  meta: RequestMeta,
  config: AppConfig,
  familyId: string = randomUUID(),
) => {
  const refresh = await createSession(userId, familyId, meta, config);
  const accessToken = await signAccessToken(userId, config);
  return {
    accessToken,
    accessTokenExpiresIn: config.auth.accessTokenTtlSeconds,
    ...refresh,
  };
};

export type IssuedTokens = Awaited<ReturnType<typeof issueTokens>>;

const revokeAllSessions = async (userId: string, session?: ClientSession) => {
  await Session.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    session ? { session } : {},
  );
};

// ---------- one-time email tokens ----------

const createAuthToken = async (userId: string, type: AuthTokenType, ttlMs: number) => {
  // an older link of the same kind stops working when a new one is sent
  await AuthToken.updateMany({ userId, type, usedAt: null }, { $set: { usedAt: new Date() } });
  const token = generateToken();
  await AuthToken.create({
    userId,
    type,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + ttlMs),
  });
  return token;
};

// marks the token as used in the same step as finding it, so two requests with
// the same link cannot both succeed
const consumeAuthToken = async (token: string, type: AuthTokenType, session?: ClientSession) => {
  const row = await AuthToken.findOneAndUpdate(
    {
      tokenHash: hashToken(token),
      type,
      usedAt: null,
      expiresAt: mongoose.trusted({ $gt: new Date() }),
    },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after", ...(session ? { session } : {}) },
  );
  if (!row) throw badRequest("This link is invalid or has expired");
  return row;
};

// email problems should not fail the request (the user can ask for a new link),
// but we want to see them in the logs
const sendSafely = async (deps: AuthDeps, send: () => Promise<void>, what: string) => {
  try {
    await send();
  } catch (error) {
    deps.logger.error({ err: error, email: what }, "Failed to send email");
  }
};

const sendVerificationLink = async (user: UserDocument, deps: AuthDeps) => {
  const token = await createAuthToken(
    user._id.toString(),
    "EMAIL_VERIFICATION",
    EMAIL_VERIFICATION_TTL_MS,
  );
  const link = `${deps.config.frontendUrl}/verify-email?token=${token}`;
  await sendSafely(
    deps,
    () => deps.sendEmail(verificationEmail(user.email, user.name, link)),
    "verification",
  );
};

// ---------- auth actions ----------

export const registerUser = async (input: RegisterInput, meta: RequestMeta, deps: AuthDeps) => {
  // emails are unique, tell the user instead of crashing on the index
  const existing = await User.exists({ email: input.email });
  if (existing) throw conflict("Email is already registered");

  const passwordHash = await hashPassword(input.password);

  let user: UserDocument;
  try {
    // role is never taken from the request: everyone starts as a customer
    user = await User.create({
      email: input.email,
      name: input.name,
      passwordHash,
      role: "CUSTOMER",
    });
  } catch (error) {
    // two sign-ups with the same email at the same moment
    if (isDuplicateKeyError(error)) throw conflict("Email is already registered");
    throw error;
  }

  await recordAudit({
    actorId: user._id.toString(),
    action: "auth.register",
    targetType: "User",
    targetId: user._id.toString(),
    ip: meta.ip,
    requestId: meta.requestId,
  });

  await sendVerificationLink(user, deps);

  const tokens = await issueTokens(user._id.toString(), meta, deps.config);
  return { user: toPublicUser(user), tokens };
};

export const loginUser = async (input: LoginInput, meta: RequestMeta, deps: AuthDeps) => {
  const user = await User.findOne({ email: input.email }).select("+passwordHash");

  if (!user) {
    await burnPasswordCheck(input.password);
    throw unauthorized("Invalid email or password");
  }

  const passwordOk = await verifyPassword(user.passwordHash, input.password);
  if (!passwordOk) {
    await recordAudit({
      actorId: null,
      action: "auth.login_failed",
      targetType: "User",
      targetId: user._id.toString(),
      ip: meta.ip,
      requestId: meta.requestId,
    });
    throw unauthorized("Invalid email or password");
  }

  // only say "suspended" after the password was right, so this does not leak
  if (user.status !== "ACTIVE") throw forbidden("Account is suspended");

  // if we raise the argon2 settings later, old hashes get upgraded on login
  const update: Record<string, unknown> = { lastLoginAt: new Date() };
  if (argon2.needsRehash(user.passwordHash)) {
    update.passwordHash = await hashPassword(input.password);
  }
  await User.updateOne({ _id: user._id }, { $set: update });

  await recordAudit({
    actorId: user._id.toString(),
    action: "auth.login",
    targetType: "User",
    targetId: user._id.toString(),
    ip: meta.ip,
    requestId: meta.requestId,
  });

  const tokens = await issueTokens(user._id.toString(), meta, deps.config);
  return { user: toPublicUser(user), tokens };
};

// swaps a refresh token for a new access + refresh token (rotation)
export const refreshSession = async (refreshToken: string, meta: RequestMeta, deps: AuthDeps) => {
  const tokenHash = hashToken(refreshToken);
  const now = new Date();

  // find and use up the token in one atomic step. if two requests send the same
  // token, only one of them gets it.
  const current = await Session.findOneAndUpdate(
    {
      tokenHash,
      usedAt: null,
      revokedAt: null,
      expiresAt: mongoose.trusted({ $gt: now }),
    },
    { $set: { usedAt: now } },
    { returnDocument: "after" },
  );

  if (!current) {
    const old = await Session.findOne({ tokenHash });
    const reusedLate =
      old?.usedAt && !old.revokedAt && now.getTime() - old.usedAt.getTime() > REUSE_GRACE_MS;
    if (old && reusedLate) {
      // an old token came back: someone has a copy. end every session in this family.
      await Session.updateMany(
        { familyId: old.familyId, revokedAt: null },
        { $set: { revokedAt: now } },
      );
      await recordAudit({
        actorId: null,
        action: "auth.refresh_token_reused",
        targetType: "User",
        targetId: old.userId.toString(),
        metadata: { familyId: old.familyId },
        ip: meta.ip,
        requestId: meta.requestId,
      });
      deps.logger.warn(
        { userId: old.userId.toString(), familyId: old.familyId },
        "Refresh token reuse detected, session family revoked",
      );
    }
    throw unauthorized("Invalid or expired refresh token");
  }

  const user = await User.findById(current.userId);
  if (!user || user.status !== "ACTIVE") {
    await Session.updateMany({ familyId: current.familyId }, { $set: { revokedAt: now } });
    throw unauthorized("Invalid or expired refresh token");
  }

  const tokens = await issueTokens(user._id.toString(), meta, deps.config, current.familyId);
  return { user: toPublicUser(user), tokens };
};

// ends this device's session (the whole family of the given refresh token)
export const logoutSession = async (refreshToken: string | undefined) => {
  if (!refreshToken) return;
  const row = await Session.findOne({ tokenHash: hashToken(refreshToken) });
  if (!row) return;
  await Session.updateMany(
    { familyId: row.familyId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
};

// ends every session of the user, including access tokens already handed out
export const logoutAllSessions = async (userId: string, meta: RequestMeta) => {
  await runInTransaction(async (session) => {
    await User.updateOne({ _id: userId }, { $set: { tokensValidAfter: new Date() } }, { session });
    await revokeAllSessions(userId, session);
    await recordAudit(
      {
        actorId: userId,
        action: "auth.logout_all",
        targetType: "User",
        targetId: userId,
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
  });
};

export const getCurrentUser = async (userId: string) => {
  const user = await User.findById(userId);
  if (!user) throw notFound("User not found");
  return toPublicUser(user);
};

export const resendVerificationEmail = async (userId: string, deps: AuthDeps) => {
  const user = await User.findById(userId);
  if (!user) throw notFound("User not found");
  if (user.emailVerifiedAt) throw conflict("Email is already verified");
  await sendVerificationLink(user, deps);
};

export const verifyEmail = async (token: string, meta: RequestMeta) => {
  return runInTransaction(async (session) => {
    const row = await consumeAuthToken(token, "EMAIL_VERIFICATION", session);

    // only set it the first time, keeps the original verification date
    await User.updateOne(
      { _id: row.userId, emailVerifiedAt: null },
      { $set: { emailVerifiedAt: new Date() } },
      { session },
    );
    await recordAudit(
      {
        actorId: row.userId.toString(),
        action: "auth.email_verified",
        targetType: "User",
        targetId: row.userId.toString(),
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );

    const user = await User.findById(row.userId).session(session);
    if (!user) throw notFound("User not found");
    return toPublicUser(user);
  });
};

// always "succeeds" so nobody can use it to find out which emails have accounts
export const requestPasswordReset = async (email: string, deps: AuthDeps) => {
  const user = await User.findOne({ email });
  if (!user || user.status !== "ACTIVE") return;

  const token = await createAuthToken(user._id.toString(), "PASSWORD_RESET", PASSWORD_RESET_TTL_MS);
  const link = `${deps.config.frontendUrl}/reset-password?token=${token}`;

  // not awaited: waiting for smtp would make "email exists" requests slower than
  // "email unknown" ones, and that difference leaks which emails are registered
  void sendSafely(
    deps,
    () => deps.sendEmail(passwordResetEmail(user.email, user.name, link)),
    "password-reset",
  );
};

export const resetPassword = async (token: string, newPassword: string, meta: RequestMeta) => {
  // hash first: argon2 is slow and must not run inside the transaction
  const passwordHash = await hashPassword(newPassword);

  await runInTransaction(async (session) => {
    const row = await consumeAuthToken(token, "PASSWORD_RESET", session);
    const now = new Date();

    const user = await User.findById(row.userId).session(session);
    if (!user || user.status !== "ACTIVE") throw badRequest("This link is invalid or has expired");

    await User.updateOne(
      { _id: row.userId },
      {
        $set: {
          passwordHash,
          passwordChangedAt: now,
          tokensValidAfter: now,
          // they opened a link sent to this email, so the email is proven
          ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: now }),
        },
      },
      { session },
    );
    // whoever knew the old password is logged out everywhere
    await revokeAllSessions(row.userId.toString(), session);
    await recordAudit(
      {
        actorId: row.userId.toString(),
        action: "auth.password_reset",
        targetType: "User",
        targetId: row.userId.toString(),
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
  });
};

export const changePassword = async (
  userId: string,
  currentPassword: string,
  newPassword: string,
  meta: RequestMeta,
  deps: AuthDeps,
) => {
  const user = await User.findById(userId).select("+passwordHash");
  if (!user) throw notFound("User not found");

  const ok = await verifyPassword(user.passwordHash, currentPassword);
  if (!ok) throw badRequest("Current password is incorrect");

  const passwordHash = await hashPassword(newPassword);

  await runInTransaction(async (session) => {
    const now = new Date();
    await User.updateOne(
      { _id: userId },
      { $set: { passwordHash, passwordChangedAt: now, tokensValidAfter: now } },
      { session },
    );
    // other devices are logged out
    await revokeAllSessions(userId, session);
    await recordAudit(
      {
        actorId: userId,
        action: "auth.password_changed",
        targetType: "User",
        targetId: userId,
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
  });

  // this device stays logged in with a fresh session
  return issueTokens(userId, meta, deps.config);
};
