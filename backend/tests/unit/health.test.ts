import request from "supertest";
import { describe, expect, it } from "vitest";
import { getReadiness } from "../../src/services/health.service.js";
import { buildTestApp } from "../helpers/test-app.js";

describe("getReadiness", () => {
  it("is ready when there are no checks or all of them pass", async () => {
    expect((await getReadiness({}, 100)).status).toBe("ready");
    expect((await getReadiness({ a: () => Promise.resolve() }, 100)).status).toBe("ready");
  });

  it("stops waiting for a check that hangs", async () => {
    const report = await getReadiness(
      { hung: () => new Promise<void>(() => undefined), ok: () => Promise.resolve() },
      20,
    );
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
      data: { status: "ok", uptimeSeconds: expect.any(Number), timestamp: expect.any(String) },
    });
    expect(called).toBe(false);
  });

  it("GET /health/ready returns 200 when all dependencies are up", async () => {
    const app = buildTestApp({
      healthChecks: { mongodb: () => Promise.resolve(), redis: () => Promise.resolve() },
    });
    const response = await request(app).get("/api/v1/health/ready");
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("ready");
    expect(Object.keys(response.body.data.checks)).toEqual(["mongodb", "redis"]);
  });

  it("GET /health/ready returns 503 when any dependency is down", async () => {
    const app = buildTestApp({
      healthChecks: {
        mongodb: () => Promise.resolve(),
        redis: () => Promise.reject(new Error("ECONNREFUSED")),
      },
    });
    const response = await request(app).get("/api/v1/health/ready");
    expect(response.status).toBe(503);
    expect(response.body.data.status).toBe("not_ready");
    // which one is down, but not why: the reason can name internal hosts
    expect(response.body.data.checks.redis).toEqual({
      status: "down",
      latencyMs: expect.any(Number) as unknown,
    });
    expect(JSON.stringify(response.body)).not.toContain("ECONNREFUSED");
  });
});
