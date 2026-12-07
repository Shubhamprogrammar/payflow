import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { Session } from "../../src/models/session.model.js";
import { User } from "../../src/models/user.model.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  dropTestDb,
  PASSWORD,
  refreshCookieFrom,
  registerViaApi,
  tokenFromEmail,
  uniqueEmail,
} from "../helpers/auth.js";

const CSRF = { "x-payflow-csrf": "1" };

describe("auth (integration)", () => {
  const { app, emails } = buildAuthTestApp();

  beforeAll(connectTestDb);
  afterAll(dropTestDb);

  describe("register", () => {
    it("creates a customer, returns an access token and sets an httpOnly refresh cookie", async () => {
      const email = uniqueEmail();
      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({ email, password: PASSWORD, name: "Asha" });

      expect(res.status).toBe(201);
      expect(res.body.data.user).toMatchObject({
        email,
        name: "Asha",
        role: "CUSTOMER",
        status: "ACTIVE",
        emailVerified: false,
      });
      expect(res.body.data.accessToken).toEqual(expect.any(String));
      expect(res.body.data.accessTokenExpiresIn).toBe(900);
      // the refresh token is never in the body
      expect(JSON.stringify(res.body)).not.toContain("refreshToken");

      const cookie = (res.headers["set-cookie"] as unknown as string[])[0] ?? "";
      expect(cookie).toMatch(/^payflow_refresh=/);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
      expect(res.headers["cache-control"]).toBe("no-store");

      // a verification email went out
      expect(tokenFromEmail(emails, email)).toEqual(expect.any(String));
    });

    it("stores an argon2id hash and never returns it", async () => {
      const { email } = await registerViaApi(app);
      const user = await User.findOne({ email }).select("+passwordHash").lean();
      expect(user?.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user?.passwordHash).not.toContain(PASSWORD);
    });

    it("ignores a role sent by the client (mass assignment)", async () => {
      const email = uniqueEmail();
      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({ email, password: PASSWORD, name: "Sneaky", role: "SUPER_ADMIN" });
      expect(res.status).toBe(201);
      expect(res.body.data.user.role).toBe("CUSTOMER");
    });

    it("rejects a duplicate email, even with different casing", async () => {
      const { email } = await registerViaApi(app);
      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({ email: email.toUpperCase(), password: PASSWORD, name: "Again" });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("CONFLICT");
    });

    it("creates only one account when the same email registers twice at once", async () => {
      const email = uniqueEmail();
      const send = () =>
        request(app).post("/api/v1/auth/register").send({ email, password: PASSWORD, name: "X" });
      const results = await Promise.all([send(), send(), send()]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409, 409]);
      expect(await User.countDocuments({ email })).toBe(1);
    });

    it("validates the body", async () => {
      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({ email: "nope", password: "short", name: "" });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });
  });

  describe("login and /me", () => {
    it("logs in and reads the current user", async () => {
      const { email } = await registerViaApi(app);
      const login = await request(app)
        .post("/api/v1/auth/login")
        .send({ email, password: PASSWORD });
      expect(login.status).toBe(200);

      const me = await request(app).get("/api/v1/auth/me").set(bearer(login.body.data.accessToken));
      expect(me.status).toBe(200);
      expect(me.body.data.email).toBe(email);
    });

    it("gives the same answer for a wrong password and an unknown email", async () => {
      const { email } = await registerViaApi(app);
      const wrong = await request(app)
        .post("/api/v1/auth/login")
        .send({ email, password: "nope-nope" });
      const unknown = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: uniqueEmail(), password: PASSWORD });
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.error.message).toBe(unknown.body.error.message);
    });

    it("audits failed logins", async () => {
      const { email, userId } = await registerViaApi(app);
      await request(app).post("/api/v1/auth/login").send({ email, password: "wrong-pass" });
      expect(await AuditLog.countDocuments({ action: "auth.login_failed", targetId: userId })).toBe(
        1,
      );
    });

    it("rejects missing, malformed and forged access tokens", async () => {
      expect((await request(app).get("/api/v1/auth/me")).status).toBe(401);
      expect(
        (await request(app).get("/api/v1/auth/me").set("Authorization", "Token x")).status,
      ).toBe(401);
      expect((await request(app).get("/api/v1/auth/me").set(bearer("a.b.c"))).status).toBe(401);
    });

    it("blocks a suspended user, even with a token issued before the suspension", async () => {
      const { email, accessToken } = await registerViaApi(app);
      await User.updateOne({ email }, { $set: { status: "SUSPENDED" } });

      const me = await request(app).get("/api/v1/auth/me").set(bearer(accessToken));
      expect(me.status).toBe(403);

      const login = await request(app)
        .post("/api/v1/auth/login")
        .send({ email, password: PASSWORD });
      expect(login.status).toBe(403);
    });
  });

  describe("refresh token rotation", () => {
    it("requires the csrf header", async () => {
      const { cookie } = await registerViaApi(app);
      const res = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
      expect(res.status).toBe(403);
    });

    it("swaps the refresh token for a new one", async () => {
      const { cookie } = await registerViaApi(app);
      const res = await request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.data.accessToken).toEqual(expect.any(String));
      const next = refreshCookieFrom(res);
      expect(next).not.toBe("");
      expect(next).not.toBe(cookie);

      // the new one works too
      const again = await request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", next);
      expect(again.status).toBe(200);
    });

    it("rejects a missing or unknown refresh token", async () => {
      expect((await request(app).post("/api/v1/auth/refresh").set(CSRF)).status).toBe(401);
      const res = await request(app)
        .post("/api/v1/auth/refresh")
        .set(CSRF)
        .set("Cookie", "payflow_refresh=not-a-real-token");
      expect(res.status).toBe(401);
    });

    it("lets only one of two concurrent refreshes with the same token win", async () => {
      const { cookie } = await registerViaApi(app);
      const send = () => request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", cookie);
      const results = await Promise.all([send(), send(), send()]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401, 401]);

      // within the grace window this is not treated as theft: the winner's session still works
      const winner = results.find((r) => r.status === 200);
      const next = await request(app)
        .post("/api/v1/auth/refresh")
        .set(CSRF)
        .set("Cookie", refreshCookieFrom(winner as request.Response));
      expect(next.status).toBe(200);
    });

    it("revokes the whole family when an old token is reused later (theft)", async () => {
      const { cookie: first, userId } = await registerViaApi(app);
      const rotated = await request(app)
        .post("/api/v1/auth/refresh")
        .set(CSRF)
        .set("Cookie", first);
      const second = refreshCookieFrom(rotated);

      // pretend the first token was used a minute ago (past the grace window)
      await Session.updateMany(
        { userId, usedAt: mongoose.trusted({ $ne: null }) },
        { $set: { usedAt: new Date(Date.now() - 60_000) } },
      );

      const replay = await request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", first);
      expect(replay.status).toBe(401);

      // the legit user's newer token is dead too
      const legit = await request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", second);
      expect(legit.status).toBe(401);
      expect(
        await AuditLog.countDocuments({ action: "auth.refresh_token_reused", targetId: userId }),
      ).toBe(1);
    });
  });

  describe("logout", () => {
    it("ends this session and clears the cookie", async () => {
      const { cookie } = await registerViaApi(app);
      const res = await request(app).post("/api/v1/auth/logout").set(CSRF).set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(String(res.headers["set-cookie"])).toMatch(/payflow_refresh=;/);

      const refresh = await request(app)
        .post("/api/v1/auth/refresh")
        .set(CSRF)
        .set("Cookie", cookie);
      expect(refresh.status).toBe(401);
    });

    it("logout-all ends every session and existing access tokens", async () => {
      const { email, accessToken, cookie } = await registerViaApi(app);
      const other = await request(app)
        .post("/api/v1/auth/login")
        .send({ email, password: PASSWORD });

      // make sure the logout happens in a later second than the tokens were issued
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const res = await request(app).post("/api/v1/auth/logout-all").set(bearer(accessToken));
      expect(res.status).toBe(200);

      expect((await request(app).get("/api/v1/auth/me").set(bearer(accessToken))).status).toBe(401);
      expect(
        (await request(app).get("/api/v1/auth/me").set(bearer(other.body.data.accessToken))).status,
      ).toBe(401);
      expect(
        (await request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", cookie)).status,
      ).toBe(401);
    });
  });

  describe("email verification", () => {
    it("verifies the email with the link token, once", async () => {
      const { email, accessToken } = await registerViaApi(app);
      const token = tokenFromEmail(emails, email);

      const res = await request(app).post("/api/v1/auth/verify-email").send({ token });
      expect(res.status).toBe(200);
      expect(res.body.data.emailVerified).toBe(true);

      const again = await request(app).post("/api/v1/auth/verify-email").send({ token });
      expect(again.status).toBe(400);

      const me = await request(app).get("/api/v1/auth/me").set(bearer(accessToken));
      expect(me.body.data.emailVerified).toBe(true);
    });

    it("stops the old link working when a new one is requested", async () => {
      const { email, accessToken } = await registerViaApi(app);
      const oldToken = tokenFromEmail(emails, email);

      const resend = await request(app)
        .post("/api/v1/auth/resend-verification")
        .set(bearer(accessToken));
      expect(resend.status).toBe(202);
      const newToken = tokenFromEmail(emails, email);
      expect(newToken).not.toBe(oldToken);

      expect(
        (await request(app).post("/api/v1/auth/verify-email").send({ token: oldToken })).status,
      ).toBe(400);
      expect(
        (await request(app).post("/api/v1/auth/verify-email").send({ token: newToken })).status,
      ).toBe(200);
    });

    it("refuses to resend once verified", async () => {
      const { email, accessToken } = await registerViaApi(app);
      await request(app)
        .post("/api/v1/auth/verify-email")
        .send({ token: tokenFromEmail(emails, email) });
      const res = await request(app)
        .post("/api/v1/auth/resend-verification")
        .set(bearer(accessToken));
      expect(res.status).toBe(409);
    });
  });

  describe("password reset", () => {
    it("answers the same for known and unknown emails", async () => {
      const { email } = await registerViaApi(app);
      const known = await request(app).post("/api/v1/auth/forgot-password").send({ email });
      const unknown = await request(app)
        .post("/api/v1/auth/forgot-password")
        .send({ email: uniqueEmail() });
      expect(known.status).toBe(202);
      expect(unknown.status).toBe(202);
      expect(known.body).toEqual(unknown.body);
    });

    it("resets the password, logs out every session and works only once", async () => {
      const { email, accessToken, cookie } = await registerViaApi(app);
      await request(app).post("/api/v1/auth/forgot-password").send({ email });
      // the email is sent without waiting, give it a moment
      await new Promise((resolve) => setTimeout(resolve, 50));
      const token = tokenFromEmail(
        emails.filter((e) => e.subject.includes("Reset")),
        email,
      );

      await new Promise((resolve) => setTimeout(resolve, 1100));
      const res = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({ token, password: "a-brand-new-password" });
      expect(res.status).toBe(200);

      // old password and old sessions are gone
      expect(
        (await request(app).post("/api/v1/auth/login").send({ email, password: PASSWORD })).status,
      ).toBe(401);
      expect((await request(app).get("/api/v1/auth/me").set(bearer(accessToken))).status).toBe(401);
      expect(
        (await request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", cookie)).status,
      ).toBe(401);

      // new password works, and the link cannot be used again
      expect(
        (
          await request(app)
            .post("/api/v1/auth/login")
            .send({ email, password: "a-brand-new-password" })
        ).status,
      ).toBe(200);
      const reuse = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({ token, password: "yet-another-password" });
      expect(reuse.status).toBe(400);
    });
  });

  describe("change password", () => {
    it("needs the current password", async () => {
      const { accessToken } = await registerViaApi(app);
      const res = await request(app)
        .post("/api/v1/auth/change-password")
        .set(bearer(accessToken))
        .send({ currentPassword: "wrong-one", newPassword: "another-long-password" });
      expect(res.status).toBe(400);
    });

    it("changes it, keeps this device logged in and logs out the others", async () => {
      const { email, cookie: otherDevice } = await registerViaApi(app);
      const login = await request(app)
        .post("/api/v1/auth/login")
        .send({ email, password: PASSWORD });

      const res = await request(app)
        .post("/api/v1/auth/change-password")
        .set(bearer(login.body.data.accessToken))
        .send({ currentPassword: PASSWORD, newPassword: "another-long-password" });
      expect(res.status).toBe(200);

      const fresh = res.body.data.accessToken as string;
      expect((await request(app).get("/api/v1/auth/me").set(bearer(fresh))).status).toBe(200);
      expect(
        (await request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", otherDevice))
          .status,
      ).toBe(401);
      expect(
        (
          await request(app)
            .post("/api/v1/auth/refresh")
            .set(CSRF)
            .set("Cookie", refreshCookieFrom(res))
        ).status,
      ).toBe(200);
    });
  });

  describe("auth rate limit", () => {
    it("limits login attempts per ip", async () => {
      const { app: limited } = buildAuthTestApp({ AUTH_RATE_LIMIT_MAX: "3" });
      const attempt = () =>
        request(limited).post("/api/v1/auth/login").send({ email: uniqueEmail(), password: "x" });
      const statuses = [];
      for (let i = 0; i < 4; i++) statuses.push((await attempt()).status);
      expect(statuses).toEqual([401, 401, 401, 429]);
    });
  });
});
