import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Logger } from "../config/logger.js";
import type { SendEmail } from "../services/email.service.js";
import { deliverEmails, dispatchNotifications } from "../services/notification.service.js";

// notifications:
// - "dispatch" every 10 seconds: new outbox events -> notifications
// - "email" every 30 seconds: sends pending notification emails (with retries)
// both are safe to run twice or on several servers: events are marked once
// (and a unique index stops a second copy), emails are claimed one by one.

export const NOTIFICATION_QUEUE = "notifications";
const DEFAULT_PREFIX = "payflow:bull";
const DISPATCH_EVERY_MS = 10_000;
const EMAIL_EVERY_MS = 30_000;

export const createNotificationQueue = (connection: Redis, prefix = DEFAULT_PREFIX) =>
  new Queue(NOTIFICATION_QUEUE, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { count: 100 },
      // failed jobs stay listed (the dead-letter record) for inspection
      removeOnFail: { count: 1_000 },
    },
  });

export const startNotificationWorker = async (
  queue: Queue,
  connection: Redis,
  logger: Logger,
  deps: { sendEmail: SendEmail; frontendUrl: string },
) => {
  await queue.upsertJobScheduler("dispatch", { every: DISPATCH_EVERY_MS }, { name: "dispatch" });
  await queue.upsertJobScheduler("email", { every: EMAIL_EVERY_MS }, { name: "email" });

  const worker = new Worker(
    NOTIFICATION_QUEUE,
    async (job) => {
      if (job.name === "dispatch") return dispatchNotifications(logger);
      return deliverEmails(deps.sendEmail, deps.frontendUrl, logger);
    },
    { connection, prefix: queue.opts.prefix ?? DEFAULT_PREFIX, concurrency: 1 },
  );
  worker.on("failed", (job, error) => {
    logger.error({ err: error, job: job?.name, jobId: job?.id }, "Notification job failed");
  });
  worker.on("error", (error) => {
    logger.error({ err: error }, "Notification worker error");
  });
  return worker;
};
