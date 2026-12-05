import { MemoryStore } from "express-rate-limit";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { buildTestApp, testConfig } from "../helpers/test-app.js";

describe("HTTP foundation", () => {
  describe("request ids", () => {
    it("generates a request id and echoes it on every response", async () => {
      const response = await request(buildTestApp()).get("/api/v1/health/live");
      expect(response.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("propagates a safe caller-supplied id", async () => {
      const response = await request(buildTestApp())
        .get("/api/v1/health/live")
        .set("X-Request-Id", "client-trace-1234");
      expect(response.headers["x-request-id"]).toBe("client-trace-1234");
    });

    it("replaces an unsafe caller-supplied id", async () => {
      const response = await request(buildTestApp())
        .get("/api/v1/health/live")
        .set("X-Request-Id", "bad id\twith spaces");
      expect(response.headers["x-request-id"]).not.toContain("bad");
    });
  });

  describe("error envelope", () => {
    it("returns 404 in the standard envelope with the request id", async () => {
      const response = await request(buildTestApp()).get("/api/v1/does-not-exist");
      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        success: false,
        error: {
          code: "NOT_FOUND",
          message: "Route GET /api/v1/does-not-exist not found",
          requestId: response.headers["x-request-id"],
        },
      });
    });

    it("rejects malformed JSON with 400", async () => {
      const response = await request(buildTestApp())
        .post("/api/v1/anything")
        .set("Content-Type", "application/json")
        .send('{"amount": ');
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("BAD_REQUEST");
    });

    it("rejects bodies over the configured limit with 413", async () => {
      const app = buildTestApp({ config: testConfig({ REQUEST_BODY_LIMIT: "1kb" }) });
      const response = await request(app)
        .post("/api/v1/anything")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ blob: "x".repeat(2_048) }));
      expect(response.status).toBe(413);
      expect(response.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("rejects non-JSON bodies with 415", async () => {
      const response = await request(buildTestApp())
        .post("/api/v1/anything")
        .set("Content-Type", "text/plain")
        .send("amount=100");
      expect(response.status).toBe(415);
      expect(response.body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    });
  });

  describe("security", () => {
    it("sets hardened headers and hides the framework", async () => {
      const response = await request(buildTestApp()).get("/api/v1/health/live");
      expect(response.headers["x-powered-by"]).toBeUndefined();
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.headers["content-security-policy"]).toContain("default-src 'none'");
      expect(response.headers["strict-transport-security"]).toBeDefined();
    });

    it("allows CORS for allow-listed origins only", async () => {
      const app = buildTestApp();
      const allowed = await request(app)
        .options("/api/v1/health/live")
        .set("Origin", "http://localhost:3000")
        .set("Access-Control-Request-Method", "GET");
      expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
      expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

      const blocked = await request(app)
        .options("/api/v1/health/live")
        .set("Origin", "https://evil.example")
        .set("Access-Control-Request-Method", "GET");
      expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("rate limits with the standard envelope and does not limit health probes", async () => {
      const app = buildTestApp({
        config: testConfig({ RATE_LIMIT_MAX: "2", RATE_LIMIT_WINDOW_MS: "60000" }),
        rateLimitStore: new MemoryStore(),
      });
      await request(app).get("/api/v1/x").expect(404);
      await request(app).get("/api/v1/x").expect(404);
      const limited = await request(app).get("/api/v1/x");
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe("RATE_LIMITED");
      expect(limited.headers["ratelimit-policy"]).toBeDefined();

      for (let i = 0; i < 5; i += 1) {
        await request(app).get("/api/v1/health/live").expect(200);
      }
    });
  });
});
