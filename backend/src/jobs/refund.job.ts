import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Logger } from "../config/logger.js";
import type { PaymentDeps } from "../services/payment-provider.service.js";
import { syncRefunds } from "../services/refund.service.js";

// refund status reconciliation, every 2 minutes ("sync"):
// - approved refunds that were never sent (the server stopped right after approval)
// - refunds waiting on the provider (pending, or the send got no answer: found
//   by our receipt, or sent again once it is clear the provider has none)
// - recovery refunds for money captured on closed checkouts / abandoned orders
// every step is a conditional update, so two runs at once do no harm.

export const REFUND_QUEUE = "refunds";
const DEFAULT_PREFIX = "payflow:bull";
const SYNC_EVERY_MS = 120_000;

export const createRefundQueue = (connection: Redis, prefix = DEFAULT_PREFIX) =>
  new Queue(REFUND_QUEUE, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 10_000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1_000 },
    },
  });

export const startRefundWorker = async (
  queue: Queue,
  connection: Redis,
  logger: Logger,
  paymentDeps: PaymentDeps,
) => {
  await queue.upsertJobScheduler("sync", { every: SYNC_EVERY_MS }, { name: "sync" });

  const worker = new Worker(REFUND_QUEUE, async () => syncRefunds(paymentDeps), {
    connection,
    prefix: queue.opts.prefix ?? DEFAULT_PREFIX,
    concurrency: 1,
  });

  worker.on("completed", (_job, result: { checked: number; recovered: number }) => {
    if (result.checked || result.recovered) logger.info({ result }, "Refund sync done");
  });
  worker.on("failed", (job, error) => {
    logger.error({ err: error, jobId: job?.id }, "Refund sync failed");
  });
  worker.on("error", (error) => {
    logger.error({ err: error }, "Refund worker error");
  });
  return worker;
};
