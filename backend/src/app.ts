import { API_PREFIX } from "./config/constants.js";
import express, { type Express } from "express";
import type { Store } from "express-rate-limit";
import type { AppConfig } from "./config/env.js";
import type { ErrorReporter } from "./infrastructure/observability/error-reporter.js";
import type { Logger } from "./infrastructure/observability/logger.js";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler.js";
import { httpLogger } from "./middlewares/http-logger.js";
import { globalRateLimiter } from "./middlewares/rate-limit.js";
import { requestContext } from "./middlewares/request-context.js";
import { corsPolicy, requireJsonBody, securityHeaders } from "./middlewares/security.js";
import type { HealthChecks } from "./modules/health/domain/health.js";
import { createHealthRouter } from "./modules/health/presentation/health.routes.js";

/**
 * Everything the HTTP layer needs, passed in explicitly. `createApp` performs no I/O
 * and opens no connections, so tests can build the app with fakes and the server
 * composition root (server.ts) owns all real resources.
 */
export interface AppDependencies {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly errorReporter: ErrorReporter;
  readonly healthChecks: HealthChecks;
  readonly rateLimitStore?: Store;
  readonly clock?: {
    readonly monotonicNow: () => number;
    readonly wallClock: () => Date;
    readonly uptimeSeconds: () => number;
  };
}

const systemClock = {
  monotonicNow: () => performance.now(),
  wallClock: () => new Date(),
  uptimeSeconds: () => process.uptime(),
};

export const createApp = (dependencies: AppDependencies): Express => {
  const { config, logger } = dependencies;
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", config.http.trustProxy);
  app.set("query parser", "simple");

  // 1. Correlation + logging first, so every later failure is traceable.
  app.use(requestContext());
  app.use(httpLogger(logger));

  // 2. Security headers and CORS (handles preflight before anything else runs).
  app.use(securityHeaders());
  app.use(corsPolicy(config.http.corsOrigins));

  // 3. Health probes: not rate-limited and need no body parsing.
  app.use(
    `${API_PREFIX}/health`,
    createHealthRouter({
      checks: dependencies.healthChecks,
      timeoutMs: config.health.checkTimeoutMs,
      ...(dependencies.clock ?? systemClock),
    }),
  );

  // 4. Abuse protection.
  app.use(
    globalRateLimiter({
      windowMs: config.rateLimit.windowMs,
      max: config.rateLimit.max,
      ...(dependencies.rateLimitStore ? { store: dependencies.rateLimitStore } : {}),
    }),
  );

  // 5. Raw-body routes go HERE, before the JSON parser (Phase 7: provider webhooks
  //    need the exact raw bytes to verify HMAC signatures).

  // 6. JSON body parsing with a strict size limit.
  app.use(requireJsonBody());
  app.use(express.json({ limit: config.http.bodyLimit, strict: true }));

  // 7. Feature module routers are mounted under API_PREFIX in later phases.

  // 8. Fallthrough + centralized error handling (must be last).
  app.use(notFoundHandler());
  app.use(errorHandler({ logger, errorReporter: dependencies.errorReporter }));

  return app;
};
