import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Logger } from "../config/logger.js";
import { runScheduledReconciliation } from "../services/reconciliation.service.js";
import {
  runScheduledSettlement,
  syncTransfers,
  type SettlementDeps,
} from "../services/settlement.service.js";

// payouts and reconciliation:
// - "settle" on SETTLEMENT_SCHEDULE (weekly): makes the day's batch and sends it.
//   the batch key is the local date, so a second run that day changes nothing.
// - "verify" every 2 minutes: sends transfers never sent, checks open ones.
// - "reconcile" on RECONCILIATION_SCHEDULE (daily): compares the last 25 hours.
// every step is idempotent, so retries and duplicate runs are safe.

export const SETTLEMENT_QUEUE = "settlements";
const DEFAULT_PREFIX = "payflow:bull";
const VERIFY_EVERY_MS = 120_000;

export const createSettlementQueue = (connection: Redis, prefix = DEFAULT_PREFIX) =>
  new Queue(SETTLEMENT_QUEUE, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnComplete: { count: 200 },
      // failed jobs stay listed (the dead-letter record) for inspection
      removeOnFail: { count: 1_000 },
    },
  });

export const startSettlementWorker = async (
  queue: Queue,
  connection: Redis,
  logger: Logger,
  deps: SettlementDeps,
) => {
  const { schedule, timezone } = deps.config.settlements;
  await queue.upsertJobScheduler("settle", { pattern: schedule, tz: timezone }, { name: "settle" });
  await queue.upsertJobScheduler("verify", { every: VERIFY_EVERY_MS }, { name: "verify" });
  await queue.upsertJobScheduler(
    "reconcile",
    { pattern: deps.config.reconciliation.schedule, tz: timezone },
    { name: "reconcile" },
  );

  const worker = new Worker(
    SETTLEMENT_QUEUE,
    async (job) => {
      if (job.name === "settle") return runScheduledSettlement(deps);
      if (job.name === "reconcile") return runScheduledReconciliation(deps);
      return syncTransfers(deps);
    },
    { connection, prefix: queue.opts.prefix ?? DEFAULT_PREFIX, concurrency: 1 },
  );

  worker.on("completed", (job, result: unknown) => {
    if (job.name !== "verify") logger.info({ job: job.name, result }, "Settlement job done");
  });
  worker.on("failed", (job, error) => {
    logger.error({ err: error, job: job?.name, jobId: job?.id }, "Settlement job failed");
  });
  worker.on("error", (error) => {
    logger.error({ err: error }, "Settlement worker error");
  });
  return worker;
};
