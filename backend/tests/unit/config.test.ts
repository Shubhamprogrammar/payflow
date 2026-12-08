import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/env.js";

const base = {
  MONGODB_URI: "mongodb://localhost:27018/payflow",
  REDIS_URL: "redis://localhost:6380",
  JWT_ACCESS_SECRET: "a-test-secret-that-is-at-least-32-chars",
};

// what production needs on top of base
const prodExtras = {
  SMTP_HOST: "smtp.example.com",
  CLOUDINARY_CLOUD_NAME: "demo",
  CLOUDINARY_API_KEY: "123",
  CLOUDINARY_API_SECRET: "abc",
  RAZORPAY_KEY_ID: "rzp_live_abc123",
  RAZORPAY_KEY_SECRET: "live-secret",
  TRUST_PROXY: "1",
  CORS_ORIGINS: "https://payflow.example.com",
  FRONTEND_URL: "https://payflow.example.com",
};

describe("loadConfig", () => {
  it("applies safe defaults", () => {
    const config = loadConfig(base);
    expect(config.env).toBe("development");
    expect(config.http.port).toBe(4000);
    expect(config.http.bodyLimit).toBe("100kb");
    expect(config.http.corsOrigins).toEqual(["http://localhost:3000"]);
    expect(config.mongo.autoIndex).toBe(true);
    expect(config.log.level).toBe("debug");
  });

  it("disables autoIndex and uses info logging in production", () => {
    const config = loadConfig({ ...base, NODE_ENV: "production", ...prodExtras });
    expect(config.isProduction).toBe(true);
    expect(config.mongo.autoIndex).toBe(false);
    expect(config.log.level).toBe("info");
  });

  it("parses boolean strings strictly ('false' is false)", () => {
    expect(loadConfig({ ...base, MONGODB_AUTO_INDEX: "false" }).mongo.autoIndex).toBe(false);
    expect(loadConfig({ ...base, MONGODB_AUTO_INDEX: "1" }).mongo.autoIndex).toBe(true);
    expect(() => loadConfig({ ...base, MONGODB_AUTO_INDEX: "yes" })).toThrow(/MONGODB_AUTO_INDEX/);
  });

  it("parses comma-separated CORS origins and rejects paths or wildcards", () => {
    const config = loadConfig({
      ...base,
      CORS_ORIGINS: "https://app.payflow.dev, http://localhost:3000",
    });
    expect(config.http.corsOrigins).toEqual(["https://app.payflow.dev", "http://localhost:3000"]);
    expect(() => loadConfig({ ...base, CORS_ORIGINS: "*" })).toThrow(/CORS_ORIGINS/);
    expect(() => loadConfig({ ...base, CORS_ORIGINS: "https://a.com/path" })).toThrow(
      /CORS_ORIGINS/,
    );
  });

  it("builds the auth and email config", () => {
    const config = loadConfig(base);
    expect(config.auth.accessTokenTtlSeconds).toBe(900);
    expect(config.auth.cookieSameSite).toBe("strict");
    expect(config.auth.cookieSecure).toBe(false);
    expect(config.email.smtp).toBeUndefined();

    const prod = loadConfig({
      ...base,
      NODE_ENV: "production",
      ...prodExtras,
      SMTP_PORT: "465",
      FRONTEND_URL: "https://payflow.example.com/",
    });
    expect(prod.auth.cookieSecure).toBe(true);
    expect(prod.email.smtp).toMatchObject({ host: "smtp.example.com", port: 465, secure: true });
    expect(prod.frontendUrl).toBe("https://payflow.example.com");
  });

  it("rejects weak or inconsistent auth settings", () => {
    expect(() => loadConfig({ ...base, JWT_ACCESS_SECRET: "short" })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadConfig({ ...base, NODE_ENV: "production" })).toThrow(/SMTP_HOST/);
    expect(() =>
      loadConfig({ ...base, NODE_ENV: "production", SMTP_HOST: "smtp.example.com" }),
    ).toThrow(/CLOUDINARY_CLOUD_NAME/);
    const noRazorpay = { ...prodExtras, RAZORPAY_KEY_ID: "", RAZORPAY_KEY_SECRET: "" };
    expect(() => loadConfig({ ...base, NODE_ENV: "production", ...noRazorpay })).toThrow(
      /RAZORPAY_KEY_ID/,
    );
    // half-configured cloudinary is a mistake, not "off"
    expect(() => loadConfig({ ...base, CLOUDINARY_CLOUD_NAME: "demo" })).toThrow(/CLOUDINARY_/);
    expect(() => loadConfig({ ...base, REFRESH_COOKIE_SAME_SITE: "none" })).toThrow(
      /REFRESH_COOKIE_SECURE/,
    );
  });

  it("treats empty strings as unset", () => {
    expect(loadConfig({ ...base, PORT: "" }).http.port).toBe(4000);
  });

  it("reports every invalid key without echoing secret values", () => {
    const secret = "super-secret-value";
    try {
      loadConfig({ MONGODB_URI: secret, PORT: "99999" });
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toMatch(/MONGODB_URI/);
      expect(message).toMatch(/REDIS_URL/);
      expect(message).toMatch(/PORT/);
      expect(message).not.toContain(secret);
    }
  });

  it("refuses laptop settings in production", () => {
    const prod = { ...base, NODE_ENV: "production", ...prodExtras };
    expect(loadConfig(prod).http.trustProxy).toBe(1);
    const noProxy: Record<string, string> = { ...prod };
    delete noProxy.TRUST_PROXY;
    expect(() => loadConfig(noProxy)).toThrow(/TRUST_PROXY: set it in production/);
    expect(loadConfig({ ...noProxy, NODE_ENV: "development" }).http.trustProxy).toBe(0);
    expect(() => loadConfig({ ...prod, CORS_ORIGINS: "http://payflow.example.com" })).toThrow(
      /CORS_ORIGINS/,
    );
    expect(() => loadConfig({ ...prod, FRONTEND_URL: "http://payflow.example.com" })).toThrow(
      /FRONTEND_URL/,
    );
    // a local smoke test of the production image (docker compose) still boots
    const local = { CORS_ORIGINS: "http://localhost:3000", FRONTEND_URL: "http://localhost:3000" };
    expect(loadConfig({ ...prod, ...local }).http.corsOrigins).toEqual(["http://localhost:3000"]);
    expect(() => loadConfig({ ...prod, REFRESH_COOKIE_SECURE: "false" })).toThrow(
      /REFRESH_COOKIE_SECURE: must not be false/,
    );
  });
});
