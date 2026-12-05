import { randomUUID } from "node:crypto";
import { ConnectionStates, type Connection } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { connectMongo, createMongoHealthCheck } from "../../src/infrastructure/database/mongo.js";
import { createRedisRateLimitStore } from "../../src/infrastructure/redis/rate-limit-store.js";
import {
  connectRedis,
  createRedisHealthCheck,
  type RedisClient,
} from "../../src/infrastructure/redis/redis.js";
import { buildTestApp, silentLogger, testConfig } from "../helpers/test-app.js";

const redisUrl = inject("redisUrl");

describe("readiness against real MongoDB", () => {
  let connection: Connection;

  beforeAll(async () => {
    const uri = new URL(inject("mongoUri"));
    uri.pathname = `/payflow_it_${randomUUID().slice(0, 8)}`;
    connection = await connectMongo({ uri: uri.toString(), autoIndex: true, logger: silentLogger });
  });

  afterAll(async () => {
    if (connection.readyState === ConnectionStates.connected) await connection.close();
  });

  it("is ready while MongoDB is reachable and not ready after it goes away", async () => {
    const app = buildTestApp({ healthChecks: { mongodb: createMongoHealthCheck(connection) } });

    const ready = await request(app).get("/api/v1/health/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.data.checks.mongodb.status).toBe("up");

    await connection.close();
    const notReady = await request(app).get("/api/v1/health/ready");
    expect(notReady.status).toBe(503);
    expect(notReady.body.data.checks.mongodb.status).toBe("down");
  });
});

describe.runIf(redisUrl)("Redis infrastructure", () => {
  let redis: RedisClient;

  beforeAll(async () => {
    redis = await connectRedis({
      url: redisUrl ?? "",
      logger: silentLogger,
      connectionName: "payflow-it",
    });
  });

  afterAll(async () => {
    await redis.quit();
  });

  it("answers the health check", async () => {
    await expect(createRedisHealthCheck(redis)()).resolves.toBeUndefined();
  });

  it("shares rate-limit counters across app instances through Redis", async () => {
    const prefix = `payflow:it:rl:${randomUUID()}:`;
    const config = testConfig({ RATE_LIMIT_MAX: "3", RATE_LIMIT_WINDOW_MS: "60000" });
    // Two independent app instances = two backend replicas behind a load balancer.
    const instanceA = buildTestApp({
      config,
      rateLimitStore: createRedisRateLimitStore(redis, prefix),
    });
    const instanceB = buildTestApp({
      config,
      rateLimitStore: createRedisRateLimitStore(redis, prefix),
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
