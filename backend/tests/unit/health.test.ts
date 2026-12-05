import request from "supertest";
import { describe, expect, it } from "vitest";
import { getReadiness } from "../../src/modules/health/application/check-health.js";
import { deriveReadiness } from "../../src/modules/health/domain/health.js";
import { buildTestApp } from "../helpers/test-app.js";

const fixedClock = {
  monotonicNow: () => 0,
  wallClock: () => new Date("2026-01-01T00:00:00.000Z"),
  uptimeSeconds: () => 12.4,
};

describe("deriveReadiness", () => {
  it("is ready only when every check is up", () => {
    expect(deriveReadiness({})).toBe("ready");
    expect(deriveReadiness({ a: { status: "up", latencyMs: 1 } })).toBe("ready");
    expect(
      deriveReadiness({ a: { status: "up", latencyMs: 1 }, b: { status: "down", latencyMs: 1 } }),
    ).toBe("not_ready");
  });
});

describe("getReadiness", () => {
  it("bounds hung checks with a timeout", async () => {
    const readiness = getReadiness({
      ...fixedClock,
      timeoutMs: 20,
      checks: { hung: () => new Promise<void>(() => undefined), ok: () => Promise.resolve() },
    });
    const report = await readiness();
    expect(report.status).toBe("not_ready");
    expect(report.checks.ok?.status).toBe("up");
    expect(report.checks.hung).toMatchObject({
      status: "down",
      error: expect.stringMatching(/timed out/),
    });
  });
});

describe("health routes", () => {
  it("GET /health/live returns 200 without touching dependencies", async () => {
    let called = false;
    const app = buildTestApp({
      clock: fixedClock,
      healthChecks: {
        db: () => {
          called = true;
          return Promise.resolve();
        },
      },
    });
    const response = await request(app).get("/api/v1/health/live");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      success: true,
      data: { status: "ok", uptimeSeconds: 12, timestamp: "2026-01-01T00:00:00.000Z" },
    });
    expect(called).toBe(false);
  });

  it("GET /health/ready returns 200 when all dependencies are up", async () => {
    const app = buildTestApp({
      clock: fixedClock,
      healthChecks: { mongodb: () => Promise.resolve(), redis: () => Promise.resolve() },
    });
    const response = await request(app).get("/api/v1/health/ready");
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("ready");
    expect(Object.keys(response.body.data.checks)).toEqual(["mongodb", "redis"]);
  });

  it("GET /health/ready returns 503 when any dependency is down", async () => {
    const app = buildTestApp({
      clock: fixedClock,
      healthChecks: {
        mongodb: () => Promise.resolve(),
        redis: () => Promise.reject(new Error("ECONNREFUSED")),
      },
    });
    const response = await request(app).get("/api/v1/health/ready");
    expect(response.status).toBe(503);
    expect(response.body.data.status).toBe("not_ready");
    expect(response.body.data.checks.redis).toMatchObject({
      status: "down",
      error: "ECONNREFUSED",
    });
  });
});
