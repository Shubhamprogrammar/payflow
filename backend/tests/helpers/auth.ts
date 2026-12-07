import { randomUUID } from "node:crypto";
import type { Express } from "express";
import mongoose from "mongoose";
import request from "supertest";
import { inject } from "vitest";
import type { UserRole } from "../../src/config/constants.js";
import { connectDB, disconnectDB } from "../../src/config/db.js";
import { User } from "../../src/models/user.model.js";
import { hashPassword } from "../../src/services/auth.service.js";
import type { EmailMessage } from "../../src/services/email.service.js";
import { createFakeStorage } from "./storage.js";
import { buildTestApp, silentLogger, testConfig } from "./test-app.js";

export const PASSWORD = "correct-horse-battery";

// a fresh database per test file, with all indexes built (unique email etc.)
export const connectTestDb = async () => {
  const url = new URL(inject("mongoUri"));
  url.pathname = `/payflow_it_${randomUUID().slice(0, 8)}`;
  await connectDB(url.toString(), true, silentLogger);
  await mongoose.connection.syncIndexes();
};

export const dropTestDb = async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
};

// app with a fake mailbox (every "sent" email lands in `emails`) and fake file storage
export const buildAuthTestApp = (env: Record<string, string> = {}) => {
  const emails: EmailMessage[] = [];
  const fakeStorage = createFakeStorage();
  const app = buildTestApp({
    storage: fakeStorage.storage,
    config: testConfig({ AUTH_RATE_LIMIT_MAX: "10000", RATE_LIMIT_MAX: "10000", ...env }),
    sendEmail: (message) => {
      emails.push(message);
      return Promise.resolve();
    },
  });
  return { app, emails, files: fakeStorage };
};

// pulls the token out of the last email sent to this address
export const tokenFromEmail = (emails: EmailMessage[], to: string) => {
  const email = emails.filter((e) => e.to === to).at(-1);
  const match = email?.text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error(`No token email for ${to}`);
  return match[1];
};

// "payflow_refresh=abc" from the Set-Cookie header, ready for a Cookie header
export const refreshCookieFrom = (res: request.Response) => {
  const raw = res.headers["set-cookie"] as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const cookie = list.find((c) => c.startsWith("payflow_refresh="));
  return cookie?.split(";")[0] ?? "";
};

export const uniqueEmail = (prefix = "user") => `${prefix}-${randomUUID().slice(0, 8)}@example.com`;

// registers through the api, like a real user
export const registerViaApi = async (app: Express, email = uniqueEmail()) => {
  const res = await request(app)
    .post("/api/v1/auth/register")
    .send({ email, password: PASSWORD, name: "Test User" });
  if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res.body)}`);
  return {
    email,
    userId: res.body.data.user.id as string,
    accessToken: res.body.data.accessToken as string,
    cookie: refreshCookieFrom(res),
  };
};

// creates a user straight in the database (for admins, which the api cannot create)
// and logs in through the api
export const createUserAndLogin = async (
  app: Express,
  role: UserRole,
  options: { verified?: boolean } = {},
) => {
  const email = uniqueEmail(role.toLowerCase());
  const user = await User.create({
    email,
    name: `${role} user`,
    passwordHash: await hashPassword(PASSWORD),
    role,
    emailVerifiedAt: options.verified === false ? null : new Date(),
  });
  const res = await request(app).post("/api/v1/auth/login").send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${JSON.stringify(res.body)}`);
  return {
    email,
    userId: user._id.toString(),
    accessToken: res.body.data.accessToken as string,
    cookie: refreshCookieFrom(res),
  };
};

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
