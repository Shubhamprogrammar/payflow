import type { Server } from "node:http";
import { createApp } from "./app.js";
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
import { createLedgerQueue, startLedgerWorker } from "./jobs/ledger.job.js";
import { createNotificationQueue, startNotificationWorker } from "./jobs/notification.job.js";
import { createRefundQueue, startRefundWorker } from "./jobs/refund.job.js";
import { createSettlementQueue, startSettlementWorker } from "./jobs/settlement.job.js";
import { createWebhookQueue, enqueueWebhook, startWebhookWorker } from "./jobs/webhook.job.js";
import { createEmailSender } from "./services/email.service.js";
import { buildPaymentDeps, createPaymentProviders } from "./services/payment-provider.service.js";
import { createPayoutSimulator } from "./services/payout-simulator.js";
import { startWatchdog, type QueueStats } from "./services/system.service.js";

const startServer = async () => {
  const config = loadConfig(process.env);
  const logger = createLogger(config);

  await connectDB(config.mongo.uri, config.mongo.autoIndex, logger);
  const redis = await connectRedis(config.redis.url, logger);

  // the same providers for the api and the worker (those whose keys are set)
  const paymentProviders = createPaymentProviders(config);
  if (paymentProviders.length === 0) {
    logger.warn("No payment provider keys set: online payments are turned off");
  } else {
    logger.info({ providers: paymentProviders.map((p) => p.name) }, "Payment providers ready");
  }

  // background jobs (bullmq) use their own redis connections
  const queueConnection = createQueueConnection(config.redis.url, "payflow-queue");
  const checkoutExpiryQueue = createCheckoutExpiryQueue(queueConnection);
  const webhookQueue = createWebhookQueue(queueConnection);
  const refundQueue = createRefundQueue(queueConnection);
  const ledgerQueue = createLedgerQueue(queueConnection);
  const settlementQueue = createSettlementQueue(queueConnection);
  const notificationQueue = createNotificationQueue(queueConnection);
  const payoutSimulator = createPayoutSimulator(config);
  // RUN_WORKERS=false when the workers run in a separate process
  const workerConnection = config.jobs.runWorkers
    ? createQueueConnection(config.redis.url, "payflow-worker")
    : null;
  const workerPaymentDeps = buildPaymentDeps(config, logger, paymentProviders);
  const workers = workerConnection
    ? [
        await startCheckoutExpiryWorker(
          checkoutExpiryQueue,
          workerConnection,
          logger,
          workerPaymentDeps,
        ),
        await startWebhookWorker(webhookQueue, workerConnection, logger, workerPaymentDeps),
        await startRefundWorker(refundQueue, workerConnection, logger, workerPaymentDeps),
        await startLedgerWorker(ledgerQueue, workerConnection, logger),
        await startSettlementWorker(settlementQueue, workerConnection, logger, {
          ...workerPaymentDeps,
          simulator: payoutSimulator,
        }),
        await startNotificationWorker(notificationQueue, workerConnection, logger, {
          sendEmail: createEmailSender(config, logger),
          frontendUrl: config.frontendUrl,
        }),
      ]
    : [];
  if (workers.length > 0) logger.info("Background workers started in this process");

  // job counts for GET /admin/system-status and the watchdog
  const queues = [
    checkoutExpiryQueue,
    webhookQueue,
    refundQueue,
    ledgerQueue,
    settlementQueue,
    notificationQueue,
  ];
  const queueStats: QueueStats = () =>
    Promise.all(
      queues.map(async (q) => {
        const counts = await q.getJobCounts("waiting", "active", "delayed", "failed");
        return {
          name: q.name,
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          delayed: counts.delayed ?? 0,
          failed: counts.failed ?? 0,
        };
      }),
    );
  // every 5 minutes: a warn log line when money is stuck somewhere (alert on it)
  const stopWatchdog = startWatchdog(logger, queueStats);

  // becomes true when we start shutting down, so /health/ready returns 503
  let shuttingDown = false;

  const app = createApp({
    config,
    logger,
    rateLimitStore: createRateLimitStore(redis, "payflow:rl:global:"),
    authRateLimitStore: createRateLimitStore(redis, "payflow:rl:auth:"),
    scheduleCheckoutExpiry: scheduleCheckoutExpiry(checkoutExpiryQueue),
    paymentProviders,
    enqueueWebhook: enqueueWebhook(webhookQueue),
    payoutSimulator,
    queueStats,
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

    stopWatchdog();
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
      ["workers", () => Promise.all(workers.map((w) => w.close()))],
      ["queues", () => Promise.all(queues.map((q) => q.close()))],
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
