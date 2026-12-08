import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Logger } from "../config/logger.js";
import { autoCompleteBookings } from "../services/booking.service.js";
import {
  expireDueCheckout,
  reconcileStuckPayments,
  sweepDueCheckouts,
  type PaymentDeps,
} from "../services/payment.service.js";

// releases the stock, slots and coupons of checkouts that were not paid in time.
//
// two kinds of jobs on one queue:
// - "expire": one delayed job per checkout, runs when its time is up
// - "sweep":  every minute, expires anything that is due. it covers jobs that
//             were never queued (redis was down) or got lost.
// both are safe to run twice: expiring an already closed checkout does nothing.
// if a payment was started, the provider is asked first (the customer may have
// paid): a paid checkout is fulfilled instead of expired.
// - "reconcile-payments": every 2 minutes, finishes captures whose answer was
//             lost (provider timeout, crash) without waiting for expiry.
// - "complete-bookings": every 15 minutes, completes confirmed bookings nobody
//             marked, BOOKING_AUTO_COMPLETE_HOURS after they ended.

export const CHECKOUT_EXPIRY_QUEUE = "checkout-expiry";
// tests pass their own prefix so they never touch a real queue
const DEFAULT_PREFIX = "payflow:bull";
const SWEEP_EVERY_MS = 60_000;
const RECONCILE_EVERY_MS = 120_000;
const COMPLETE_BOOKINGS_EVERY_MS = 15 * 60_000;

interface ExpireJobData {
  checkoutId: string;
}

export const createCheckoutExpiryQueue = (connection: Redis, prefix = DEFAULT_PREFIX) =>
  new Queue<ExpireJobData>(CHECKOUT_EXPIRY_QUEUE, {
    connection,
    prefix,
    defaultJobOptions: {
      // a failing job is retried with growing waits: 5s, 10s, 20s, 40s, 80s
      attempts: 5,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { count: 1_000 },
      // failed jobs are kept (our dead-letter list) so they can be inspected
      removeOnFail: { count: 5_000 },
    },
  });

// used by checkout.service (through app.ts) right after a checkout is created
export const scheduleCheckoutExpiry =
  (queue: Queue<ExpireJobData>) => async (checkoutId: string, expiresAt: Date) => {
    await queue.add(
      "expire",
      { checkoutId },
      {
        // one job per checkout even if this is called twice (bullmq ids cannot contain ":")
        jobId: `expire-${checkoutId}`,
        // a second late, so a small clock difference never runs it too early
        delay: Math.max(0, expiresAt.getTime() - Date.now()) + 1_000,
      },
    );
  };

export const startCheckoutExpiryWorker = async (
  queue: Queue<ExpireJobData>,
  connection: Redis,
  logger: Logger,
  paymentDeps: PaymentDeps,
) => {
  await queue.upsertJobScheduler("sweep", { every: SWEEP_EVERY_MS }, { name: "sweep" });
  await queue.upsertJobScheduler(
    "reconcile-payments",
    { every: RECONCILE_EVERY_MS },
    { name: "reconcile-payments" },
  );

  await queue.upsertJobScheduler(
    "complete-bookings",
    { every: COMPLETE_BOOKINGS_EVERY_MS },
    { name: "complete-bookings" },
  );

  const worker = new Worker<ExpireJobData>(
    CHECKOUT_EXPIRY_QUEUE,
    async (job) => {
      if (job.name === "sweep") return { expired: await sweepDueCheckouts(paymentDeps) };
      if (job.name === "complete-bookings") return autoCompleteBookings(paymentDeps);
      if (job.name === "reconcile-payments") {
        return { captured: await reconcileStuckPayments(paymentDeps) };
      }
      return { expired: await expireDueCheckout(job.data.checkoutId, paymentDeps) };
    },
    // same prefix as the queue, or the worker would watch another queue
    { connection, prefix: queue.opts.prefix ?? DEFAULT_PREFIX, concurrency: 5 },
  );

  worker.on(
    "completed",
    (job, result: { expired?: number | boolean; captured?: number; completed?: number }) => {
      if (result.expired || result.captured || result.completed) {
        logger.info({ job: job.name, result }, "Checkout/payment job done");
      }
    },
  );
  worker.on("failed", (job, error) => {
    const finalAttempt = job ? job.attemptsMade >= (job.opts.attempts ?? 1) : true;
    logger.error(
      { err: error, job: job?.name, jobId: job?.id, attempts: job?.attemptsMade },
      finalAttempt
        ? "Checkout expiry job failed for good (kept as failed)"
        : "Job failed, retrying",
    );
  });
  worker.on("error", (error) => {
    logger.error({ err: error }, "Checkout expiry worker error");
  });
  return worker;
};
