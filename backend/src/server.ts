import type { Server } from "node:http";
import { createApp, createPaymentProvider } from "./app.js";
import { checkMongoHealth, connectDB, disconnectDB } from "./config/db.js";
import { loadConfig } from "./config/env.js";
import { createLogger } from "./config/logger.js";
import {
  checkRedisHealth,
  connectRedis,
  createQueueConnection,
  createRateLimitStore,
} from "./config/redis.js";
import {
  createCheckoutExpiryQueue,
  scheduleCheckoutExpiry,
  startCheckoutExpiryWorker,
} from "./jobs/checkout-expiry.job.js";

const startServer = async () => {
  const config = loadConfig(process.env);
  const logger = createLogger(config);

  await connectDB(config.mongo.uri, config.mongo.autoIndex, logger);
  const redis = await connectRedis(config.redis.url, logger);

  // one provider for the api and the worker (null if razorpay keys are not set)
  const paymentProvider = createPaymentProvider(config);
  if (!paymentProvider) logger.warn("Razorpay keys not set: online payments are turned off");

  // background jobs (bullmq) use their own redis connections
  const queueConnection = createQueueConnection(config.redis.url, "payflow-queue");
  const checkoutExpiryQueue = createCheckoutExpiryQueue(queueConnection);
  // RUN_WORKERS=false when the workers run in a separate process
  const workerConnection = config.jobs.runWorkers
    ? createQueueConnection(config.redis.url, "payflow-worker")
    : null;
  const worker = workerConnection
    ? await startCheckoutExpiryWorker(checkoutExpiryQueue, workerConnection, logger, {
        config,
        logger,
        provider: paymentProvider,
      })
    : null;
  if (worker) logger.info("Background workers started in this process");

  // becomes true when we start shutting down, so /health/ready returns 503
  let shuttingDown = false;

  const app = createApp({
    config,
    logger,
    rateLimitStore: createRateLimitStore(redis, "payflow:rl:global:"),
    authRateLimitStore: createRateLimitStore(redis, "payflow:rl:auth:"),
    scheduleCheckoutExpiry: scheduleCheckoutExpiry(checkoutExpiryQueue),
    paymentProvider,
    healthChecks: {
      mongodb: checkMongoHealth,
      redis: () => checkRedisHealth(redis),
      lifecycle: () =>
        shuttingDown ? Promise.reject(new Error("Instance is shutting down")) : Promise.resolve(),
    },
  });

  const server: Server = await new Promise((resolve, reject) => {
    const s = app.listen(config.http.port, config.http.host);
    s.once("listening", () => {
      resolve(s);
    });
    s.once("error", reject);
  });

  // keep-alive a bit longer than the load balancer (60s), avoids random 502 errors
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  logger.info({ host: config.http.host, port: config.http.port }, "PayFlow API listening");

  // stop taking new requests, finish the running ones, then close redis and mongo
  const shutdown = async (reason: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ reason }, "Graceful shutdown started");

    // if closing takes too long, just exit
    const timer = setTimeout(() => {
      logger.fatal({ timeoutMs: config.shutdown.timeoutMs }, "Shutdown timed out; forcing exit");
      process.exit(1);
    }, config.shutdown.timeoutMs);
    timer.unref();

    let code = exitCode;
    const steps: [string, () => Promise<unknown>][] = [
      [
        "http",
        () =>
          new Promise<void>((resolve, reject) => {
            server.close((error) => {
              if (error) reject(error);
              else resolve();
            });
            server.closeIdleConnections();
          }),
      ],
      // let a running job finish before closing its connections
      ["workers", () => worker?.close() ?? Promise.resolve()],
      ["queues", () => checkoutExpiryQueue.close()],
      ["queue redis", () => Promise.all([queueConnection.quit(), workerConnection?.quit()])],
      ["redis", () => redis.quit()],
      ["mongodb", disconnectDB],
    ];

    for (const [name, step] of steps) {
      try {
        await step();
        logger.info({ step: name }, "Shutdown step completed");
      } catch (error) {
        code = 1;
        logger.error({ err: error, step: name }, "Shutdown step failed");
      }
    }

    clearTimeout(timer);
    logger.info({ exitCode: code }, "Shutdown complete");
    process.exit(code);
  };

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

startServer().catch((error: unknown) => {
  // logger may not exist yet (for example a bad .env), so use console
  console.error("PayFlow API failed to start:", error instanceof Error ? error.message : error);
  process.exit(1);
});
