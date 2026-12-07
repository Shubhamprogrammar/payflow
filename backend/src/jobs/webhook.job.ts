import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Logger } from "../config/logger.js";
import type { PaymentDeps } from "../services/payment-provider.service.js";
import {
  processWebhookEvent,
  requeueWaitingWebhooks,
  type EnqueueWebhook,
} from "../services/webhook.service.js";

// processes saved webhook events (see webhook.service).
// - "process": one job per event (and per replay), retried with growing waits.
//              after the last retry the event becomes DEAD (dead-letter list),
//              visible at GET /webhook-events?status=DEAD and replayable.
// - "sweep":   every minute, queues events that are still waiting with no job
//              (redis was down when they arrived, or the job was lost).
// processing twice is safe: it re-reads the provider and applies idempotent updates.

export const WEBHOOK_QUEUE = "webhooks";
const DEFAULT_PREFIX = "payflow:bull";
const SWEEP_EVERY_MS = 60_000;
// 10s, 20s, 40s ... about 42 minutes in all before giving up
const ATTEMPTS = 8;

interface WebhookJobData {
  eventId?: string;
}

export const createWebhookQueue = (connection: Redis, prefix = DEFAULT_PREFIX) =>
  new Queue<WebhookJobData>(WEBHOOK_QUEUE, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: ATTEMPTS,
      backoff: { type: "exponential", delay: 10_000 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 5_000 },
    },
  });

export const enqueueWebhook =
  (queue: Queue<WebhookJobData>): EnqueueWebhook =>
  async ({ id, replays }) => {
    // the same event is queued once; a replay gets a new job
    await queue.add("process", { eventId: id }, { jobId: `webhook-${id}-${String(replays)}` });
  };

export const startWebhookWorker = async (
  queue: Queue<WebhookJobData>,
  connection: Redis,
  logger: Logger,
  paymentDeps: PaymentDeps,
) => {
  await queue.upsertJobScheduler("sweep", { every: SWEEP_EVERY_MS }, { name: "sweep" });
  const enqueue = enqueueWebhook(queue);

  const worker = new Worker<WebhookJobData>(
    WEBHOOK_QUEUE,
    async (job) => {
      if (job.name === "sweep") return { requeued: await requeueWaitingWebhooks(enqueue) };
      if (!job.data.eventId) return {};
      const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      return { status: await processWebhookEvent(job.data.eventId, paymentDeps, { final }) };
    },
    { connection, prefix: queue.opts.prefix ?? DEFAULT_PREFIX, concurrency: 5 },
  );

  worker.on("failed", (job, error) => {
    const final = job ? job.attemptsMade >= (job.opts.attempts ?? 1) : true;
    logger.error(
      { err: error, job: job?.name, jobId: job?.id, attempts: job?.attemptsMade },
      final ? "Webhook event failed for good (now DEAD)" : "Webhook job failed, retrying",
    );
  });
  worker.on("error", (error) => {
    logger.error({ err: error }, "Webhook worker error");
  });
  return worker;
};
