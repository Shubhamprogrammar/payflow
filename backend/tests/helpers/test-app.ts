import { pino } from "pino";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";

export const TEST_ENV = {
  NODE_ENV: "test",
  MONGODB_URI: "mongodb://127.0.0.1:1/unused",
  REDIS_URL: "redis://127.0.0.1:1",
  CORS_ORIGINS: "http://localhost:3000",
  JWT_ACCESS_SECRET: "test-secret-that-is-at-least-32-characters-long",
};

export const testConfig = (overrides: Record<string, string> = {}) =>
  loadConfig({ ...TEST_ENV, ...overrides });

export const silentLogger = pino({ level: "silent" });

// app with no real db/redis, tests pass their own fake health checks
export const buildTestApp = (options: Partial<Parameters<typeof createApp>[0]> = {}) =>
  createApp({
    config: testConfig(),
    logger: silentLogger,
    healthChecks: {},
    ...options,
  });
