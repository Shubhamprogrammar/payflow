import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Logger } from "../config/logger.js";
import { publishOutbox } from "../services/ledger.service.js";

// the outbox publisher: every few seconds, turns new outbox events into ledger
// journals (services/ledger.service publishOutbox). one worker at a time is
// enough; a second one would do no harm (journals are keyed by their source).

export const LEDGER_QUEUE = "ledger";
const DEFAULT_PREFIX = "payflow:bull";
const PUBLISH_EVERY_MS = 5_000;

export const createLedgerQueue = (connection: Redis, prefix = DEFAULT_PREFIX) =>
  new Queue(LEDGER_QUEUE, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 500 },
    },
  });

export const startLedgerWorker = async (queue: Queue, connection: Redis, logger: Logger) => {
  await queue.upsertJobScheduler("publish", { every: PUBLISH_EVERY_MS }, { name: "publish" });

  const worker = new Worker(LEDGER_QUEUE, async () => publishOutbox(), {
    connection,
    prefix: queue.opts.prefix ?? DEFAULT_PREFIX,
    concurrency: 1,
  });

  worker.on(
    "completed",
    (_job, result: { published: number; journals: number; failed: number }) => {
      if (result.failed) logger.warn({ result }, "Some outbox events could not be posted");
      else if (result.journals) logger.info({ result }, "Ledger journals posted");
    },
  );
  worker.on("failed", (job, error) => {
    logger.error({ err: error, jobId: job?.id }, "Outbox publish failed");
  });
  worker.on("error", (error) => {
    logger.error({ err: error }, "Ledger worker error");
  });
  return worker;
};
