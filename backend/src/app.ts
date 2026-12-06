import express from "express";
import type { Store } from "express-rate-limit";
import { API_PREFIX } from "./config/constants.js";
import type { AppConfig } from "./config/env.js";
import type { Logger } from "./config/logger.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";
import { httpLogger, requestId } from "./middlewares/request.middleware.js";
import {
  corsPolicy,
  rateLimiter,
  requireJson,
  securityHeaders,
} from "./middlewares/security.middleware.js";
import { healthRoutes } from "./routes/health.routes.js";
import type { HealthChecks } from "./services/health.service.js";

interface AppOptions {
  config: AppConfig;
  logger: Logger;
  healthChecks: HealthChecks;
  // redis store in real server, tests can leave it out
  rateLimitStore?: Store;
}

// builds the express app. it does not connect to anything, server.ts does that,
// so tests can create the app with fake health checks.
export const createApp = ({ config, logger, healthChecks, rateLimitStore }: AppOptions) => {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", config.http.trustProxy);
  app.set("query parser", "simple");

  // the order of these middlewares matters

  // request id + logging first
  app.use(requestId());
  app.use(httpLogger(logger));

  // security headers and CORS
  app.use(securityHeaders());
  app.use(corsPolicy(config.http.corsOrigins));

  // health routes: no rate limit and no body needed
  app.use(`${API_PREFIX}/health`, healthRoutes(healthChecks, config.health.checkTimeoutMs));

  app.use(rateLimiter(config.rateLimit.windowMs, config.rateLimit.max, rateLimitStore));

  // TODO (phase 7): webhook routes need the raw body, mount them here before express.json()

  app.use(requireJson);
  app.use(express.json({ limit: config.http.bodyLimit, strict: true }));

  // TODO (phase 2+): mount feature routes here, e.g. app.use(`${API_PREFIX}/auth`, authRoutes)

  // these two must stay last
  app.use(notFoundHandler);
  app.use(errorHandler(logger));

  return app;
};
