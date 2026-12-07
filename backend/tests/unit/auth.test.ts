import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { hasPermission, PERMISSIONS, ROLE_PERMISSIONS } from "../../src/config/constants.js";
import {
  generateToken,
  hashPassword,
  hashToken,
  registerSchema,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from "../../src/services/auth.service.js";
import { canManageRole } from "../../src/services/user.service.js";
import { testConfig } from "../helpers/test-app.js";

const config = testConfig();
const key = new TextEncoder().encode(config.auth.jwtSecret);

describe("permissions", () => {
  it("gives the super admin every permission", () => {
    for (const permission of PERMISSIONS)
      expect(hasPermission("SUPER_ADMIN", permission)).toBe(true);
  });

  it("keeps admin-only permissions away from customers and sellers", () => {
    expect(hasPermission("CUSTOMER", "users:read")).toBe(false);
    expect(hasPermission("SELLER", "sellers:review")).toBe(false);
    expect(hasPermission("ADMIN", "users:read")).toBe(true);
  });

  it("reserves admin management and audit logs for the super admin", () => {
    expect(ROLE_PERMISSIONS.ADMIN).not.toContain("admins:manage");
    expect(ROLE_PERMISSIONS.ADMIN).not.toContain("audit-logs:read");
  });

  it("lets only customers apply as sellers (besides the super admin)", () => {
    expect(hasPermission("CUSTOMER", "sellers:apply")).toBe(true);
    expect(hasPermission("SELLER", "sellers:apply")).toBe(false);
    expect(hasPermission("ADMIN", "sellers:apply")).toBe(false);
  });
});

describe("canManageRole", () => {
  it("lets admins manage customers but not other admins", () => {
    expect(canManageRole("ADMIN", "CUSTOMER")).toBe(true);
    expect(canManageRole("ADMIN", "ADMIN")).toBe(false);
    expect(canManageRole("ADMIN", "SUPER_ADMIN")).toBe(false);
  });

  it("stops admins from promoting anyone to admin", () => {
    expect(canManageRole("ADMIN", "CUSTOMER", "ADMIN")).toBe(false);
    expect(canManageRole("ADMIN", "CUSTOMER", "SUPER_ADMIN")).toBe(false);
    expect(canManageRole("SUPER_ADMIN", "CUSTOMER", "ADMIN")).toBe(true);
  });

  it("never lets customers or sellers manage anyone", () => {
    expect(canManageRole("CUSTOMER", "CUSTOMER")).toBe(false);
    expect(canManageRole("SELLER", "CUSTOMER")).toBe(false);
  });
});

describe("passwords", () => {
  it("hashes with argon2id and verifies", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(hash, "correct horse battery")).toBe(true);
    expect(await verifyPassword(hash, "wrong password")).toBe(false);
  });

  it("treats a broken hash as a wrong password instead of throwing", async () => {
    expect(await verifyPassword("not-a-hash", "anything")).toBe(false);
  });
});

describe("random tokens", () => {
  it("generates long url-safe tokens that never repeat", () => {
    const tokens = new Set(Array.from({ length: 100 }, generateToken));
    expect(tokens.size).toBe(100);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("hashes tokens to a stable sha-256 hex string", () => {
    expect(hashToken("abc")).toBe(hashToken("abc"));
    expect(hashToken("abc")).not.toBe(hashToken("abd"));
    expect(hashToken("abc")).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("access tokens", () => {
  it("round-trips the user id", async () => {
    const token = await signAccessToken("64b7f0c2a1b2c3d4e5f60718", config);
    const result = await verifyAccessToken(token, config);
    expect(result.userId).toBe("64b7f0c2a1b2c3d4e5f60718");
    expect(result.issuedAt).toBeGreaterThan(0);
  });

  it("rejects a token signed with another secret", async () => {
    const other = testConfig({ JWT_ACCESS_SECRET: "another-secret-that-is-at-least-32-chars!!" });
    const token = await signAccessToken("64b7f0c2a1b2c3d4e5f60718", other);
    await expect(verifyAccessToken(token, config)).rejects.toMatchObject({
      statusCode: 401,
      message: "Invalid access token",
    });
  });

  it("rejects a tampered token", async () => {
    const token = await signAccessToken("64b7f0c2a1b2c3d4e5f60718", config);
    const [header, , signature] = token.split(".");
    const payload = Buffer.from(JSON.stringify({ sub: "000000000000000000000000" })).toString(
      "base64url",
    );
    await expect(
      verifyAccessToken(`${header ?? ""}.${payload}.${signature ?? ""}`, config),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("rejects an expired token with a clear message", async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("64b7f0c2a1b2c3d4e5f60718")
      .setIssuer(config.auth.jwtIssuer)
      .setAudience("payflow-web")
      .setIssuedAt(now - 3600)
      .setExpirationTime(now - 60)
      .sign(key);
    await expect(verifyAccessToken(token, config)).rejects.toMatchObject({
      statusCode: 401,
      message: "Access token expired",
    });
  });

  it("rejects the 'none' algorithm and wrong issuer", async () => {
    const unsigned = [
      Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url"),
      Buffer.from(JSON.stringify({ sub: "x", iss: config.auth.jwtIssuer })).toString("base64url"),
      "",
    ].join(".");
    await expect(verifyAccessToken(unsigned, config)).rejects.toMatchObject({ statusCode: 401 });

    const wrongIssuer = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("64b7f0c2a1b2c3d4e5f60718")
      .setIssuer("someone-else")
      .setAudience("payflow-web")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(key);
    await expect(verifyAccessToken(wrongIssuer, config)).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe("registerSchema", () => {
  it("normalises the email and drops fields like role (mass assignment)", () => {
    const parsed = registerSchema.parse({
      email: "  Asha@Example.COM ",
      password: "long-enough",
      name: "Asha",
      role: "SUPER_ADMIN",
    });
    expect(parsed).toEqual({ email: "asha@example.com", password: "long-enough", name: "Asha" });
  });

  it("rejects short passwords and bad emails", () => {
    expect(
      registerSchema.safeParse({ email: "a@b.co", password: "short", name: "A" }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({ email: "not-an-email", password: "long-enough", name: "A" })
        .success,
    ).toBe(false);
  });
});
