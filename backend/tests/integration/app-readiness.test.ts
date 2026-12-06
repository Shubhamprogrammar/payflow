import { randomUUID } from "node:crypto";
import mongoose, { ConnectionStates } from "mongoose";
import type { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { checkMongoHealth, connectDB, disconnectDB } from "../../src/config/db.js";
import { checkRedisHealth, connectRedis, createRateLimitStore } from "../../src/config/redis.js";
import { buildTestApp, silentLogger, testConfig } from "../helpers/test-app.js";

const redisUrl = inject("redisUrl");

describe("readiness against real MongoDB", () => {
  beforeAll(async () => {
    const uri = new URL(inject("mongoUri"));
    uri.pathname = `/payflow_it_${randomUUID().slice(0, 8)}`;
    await connectDB(uri.toString(), true, silentLogger);
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === ConnectionStates.connected) await disconnectDB();
  });

  it("is ready while MongoDB is reachable and not ready after it goes away", async () => {
    const app = buildTestApp({ healthChecks: { mongodb: checkMongoHealth } });

    const ready = await request(app).get("/api/v1/health/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.data.checks.mongodb.status).toBe("up");

    await disconnectDB();
    const notReady = await request(app).get("/api/v1/health/ready");
    expect(notReady.status).toBe(503);
    expect(notReady.body.data.checks.mongodb.status).toBe("down");
  });
});

describe.runIf(redisUrl)("Redis infrastructure", () => {
  let redis: Redis;

  beforeAll(async () => {
    redis = await connectRedis(redisUrl ?? "", silentLogger, "payflow-it");
  });

  afterAll(async () => {
    await redis.quit();
  });

  it("answers the health check", async () => {
    await expect(checkRedisHealth(redis)).resolves.toBeUndefined();
  });

  it("shares rate-limit counters across app instances through Redis", async () => {
    const prefix = `payflow:it:rl:${randomUUID()}:`;
    const config = testConfig({ RATE_LIMIT_MAX: "3", RATE_LIMIT_WINDOW_MS: "60000" });
    // Two independent app instances = two backend replicas behind a load balancer.
    const instanceA = buildTestApp({
      config,
      rateLimitStore: createRateLimitStore(redis, prefix),
    });
    const instanceB = buildTestApp({
      config,
      rateLimitStore: createRateLimitStore(redis, prefix),
    });

    await request(instanceA).get("/api/v1/x").expect(404);
    await request(instanceB).get("/api/v1/x").expect(404);
    await request(instanceA).get("/api/v1/x").expect(404);
    const limited = await request(instanceB).get("/api/v1/x");

    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");

    const keys = await redis.keys(`${prefix}*`);
    await Promise.all(keys.map((key) => redis.del(key)));
  });
});
