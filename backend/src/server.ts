/**
 * Composition root. The only place that reads process.env, opens connections and
 * wires real implementations into the functional core. Everything below this file
 * receives its dependencies as parameters.
 */
import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createMongoHealthCheck, connectMongo } from "./infrastructure/database/mongo.js";
import {
  closeHttpServer,
  createShutdown,
  startHttpServer,
} from "./infrastructure/http/server-lifecycle.js";
import { createSentryErrorReporter } from "./infrastructure/observability/error-reporter.js";
import { createLogger } from "./infrastructure/observability/logger.js";
import { createRedisRateLimitStore } from "./infrastructure/redis/rate-limit-store.js";
import { connectRedis, createRedisHealthCheck } from "./infrastructure/redis/redis.js";

const main = async (): Promise<void> => {
  const config = loadConfig(process.env);
  const logger = createLogger(config);

  const mongo = await connectMongo({
    uri: config.mongo.uri,
    autoIndex: config.mongo.autoIndex,
    logger,
  });
  const redis = await connectRedis({
    url: config.redis.url,
    logger,
    connectionName: "payflow-api",
  });

  let draining = false;

  const app = createApp({
    config,
    logger,
    errorReporter: createSentryErrorReporter(),
    rateLimitStore: createRedisRateLimitStore(redis, "payflow:rl:global:"),
    healthChecks: {
      mongodb: createMongoHealthCheck(mongo),
      redis: createRedisHealthCheck(redis),
      lifecycle: () =>
        draining ? Promise.reject(new Error("Instance is shutting down")) : Promise.resolve(),
    },
  });

  const server = await startHttpServer(app, config.http.host, config.http.port);
  // Keep-alive longer than typical load-balancer idle timeouts (60s) to avoid 502s.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  logger.info({ host: config.http.host, port: config.http.port }, "PayFlow API listening");

  const shutdown = createShutdown({
    logger,
    timeoutMs: config.shutdown.timeoutMs,
    onDraining: () => {
      draining = true;
    },
    exit: (code) => process.exit(code),
    steps: [
      { name: "http", run: () => closeHttpServer(server) },
      {
        name: "redis",
        run: async () => {
          await redis.quit();
        },
      },
      { name: "mongodb", run: () => mongo.close() },
    ],
  });

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "Unhandled promise rejection");
    void shutdown("unhandledRejection", 1);
  });
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "Uncaught exception");
    void shutdown("uncaughtException", 1);
  });
};

main().catch((error: unknown) => {
  // The logger may not exist yet (e.g. invalid config), so fall back to stderr.
  console.error("PayFlow API failed to start:", error instanceof Error ? error.message : error);
  process.exit(1);
});
