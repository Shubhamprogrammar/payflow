import type { Express } from "express";
import { pino } from "pino";
import { createApp, type AppDependencies } from "../../src/app.js";
import { loadConfig, type AppConfig } from "../../src/config/env.js";
import type { ErrorReporter } from "../../src/infrastructure/observability/error-reporter.js";

export const TEST_ENV = {
  NODE_ENV: "test",
  MONGODB_URI: "mongodb://127.0.0.1:1/unused",
  REDIS_URL: "redis://127.0.0.1:1",
  CORS_ORIGINS: "http://localhost:3000",
} as const;

export const testConfig = (overrides: Record<string, string> = {}): AppConfig =>
  loadConfig({ ...TEST_ENV, ...overrides });

export const silentLogger = pino({ level: "silent" });

export interface RecordingReporter extends ErrorReporter {
  readonly captured: { error: unknown; requestId?: string }[];
}

export const recordingReporter = (): RecordingReporter => {
  const captured: { error: unknown; requestId?: string }[] = [];
  return {
    captured,
    captureException: (error, context) => {
      captured.push({ error, ...(context.requestId ? { requestId: context.requestId } : {}) });
    },
  };
};

export const buildTestApp = (overrides: Partial<AppDependencies> = {}): Express =>
  createApp({
    config: testConfig(),
    logger: silentLogger,
    errorReporter: recordingReporter(),
    healthChecks: {},
    ...overrides,
  });
