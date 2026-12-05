import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/env.js";

const base = {
  MONGODB_URI: "mongodb://localhost:27018/payflow",
  REDIS_URL: "redis://localhost:6380",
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
    const config = loadConfig({ ...base, NODE_ENV: "production" });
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

  it("returns a deeply frozen object", () => {
    const config = loadConfig(base);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.http)).toBe(true);
    expect(Object.isFrozen(config.http.corsOrigins)).toBe(true);
  });
});
