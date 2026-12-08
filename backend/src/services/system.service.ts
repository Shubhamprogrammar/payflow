import mongoose from "mongoose";
import type { Logger } from "../config/logger.js";
import { Notification } from "../models/notification.model.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { PaymentProviderConfig } from "../models/payment-provider-config.model.js";
import { ReconciliationItem } from "../models/reconciliation-item.model.js";
import { ReconciliationRun } from "../models/reconciliation-run.model.js";
import { Refund } from "../models/refund.model.js";
import { Transfer } from "../models/transfer.model.js";
import { WebhookEvent } from "../models/webhook-event.model.js";

// the operations view (GET /admin/system-status) and the watchdog log line.
// it answers "is money stuck anywhere?": every check reads a backlog that the
// background jobs should keep near zero. no external monitoring service: the
// watchdog writes a warn log, which any log drain can alert on.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// when a backlog counts as a problem
export const SYSTEM_LIMITS = {
  // the ledger publisher runs every 5 seconds
  OUTBOX_STALE_MS: 10 * MINUTE,
  // webhooks are processed within seconds; the sweep re-queues every few minutes
  WEBHOOK_STALE_MS: 15 * MINUTE,
  // the refund job re-checks every 2 minutes
  REFUND_STALE_MS: 2 * HOUR,
  // a payout not processed after a day (matches reconciliation's DELAYED)
  TRANSFER_STALE_MS: 24 * HOUR,
  // the daily reconciliation should have run in the last 26 hours
  RECONCILIATION_MAX_AGE_MS: 26 * HOUR,
  // failed jobs in one queue before it is reported
  QUEUE_FAILED_WARN: 1,
};

export interface QueueStat {
  name: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

// server.ts passes one that reads the bullmq queues; tests pass a fake
export type QueueStats = () => Promise<QueueStat[]>;

type CheckStatus = "ok" | "warn";

interface Check {
  name: string;
  status: CheckStatus;
  value: number;
  detail: string;
}

const check = (name: string, value: number, bad: boolean, detail: string): Check => ({
  name,
  status: bad ? "warn" : "ok",
  value,
  detail,
});

const before = (now: Date, ms: number) => mongoose.trusted({ $lt: new Date(now.getTime() - ms) });

export const getSystemStatus = async (queueStats?: QueueStats, now = new Date()) => {
  const [
    outboxStale,
    outboxFailing,
    webhooksWaiting,
    webhooksDead,
    refundsStuck,
    refundsFailed,
    transfersStuck,
    transfersUnsent,
    openItems,
    lastRun,
    providers,
  ] = await Promise.all([
    OutboxEvent.countDocuments({
      status: "PENDING",
      createdAt: before(now, SYSTEM_LIMITS.OUTBOX_STALE_MS),
    }),
    OutboxEvent.countDocuments({ status: "PENDING", lastError: mongoose.trusted({ $ne: null }) }),
    WebhookEvent.countDocuments({
      status: "RECEIVED",
      updatedAt: before(now, SYSTEM_LIMITS.WEBHOOK_STALE_MS),
    }),
    WebhookEvent.countDocuments({ status: "DEAD" }),
    Refund.countDocuments({
      status: "PROCESSING",
      updatedAt: before(now, SYSTEM_LIMITS.REFUND_STALE_MS),
    }),
    Refund.countDocuments({ status: "FAILED" }),
    Transfer.countDocuments({
      status: "INITIATED",
      initiatedAt: before(now, SYSTEM_LIMITS.TRANSFER_STALE_MS),
    }),
    Transfer.countDocuments({
      status: "CALCULATED",
      createdAt: before(now, SYSTEM_LIMITS.WEBHOOK_STALE_MS),
    }),
    ReconciliationItem.countDocuments({ status: "OPEN" }),
    ReconciliationRun.findOne({ status: "COMPLETED" }).sort({ finishedAt: -1 }).lean(),
    PaymentProviderConfig.find().lean(),
  ]);
  const [emailsFailed, notifyFailing] = await Promise.all([
    Notification.countDocuments({ "email.status": "FAILED" }),
    OutboxEvent.countDocuments({ notifyError: mongoose.trusted({ $ne: null }) }),
  ]);

  const lastRunAge = lastRun?.finishedAt ? now.getTime() - lastRun.finishedAt.getTime() : null;
  const checks: Check[] = [
    check("outbox.stale", outboxStale, outboxStale > 0, "Events waiting >10 min to be booked"),
    check("outbox.failing", outboxFailing, outboxFailing > 0, "Events the ledger refused"),
    check(
      "webhooks.waiting",
      webhooksWaiting,
      webhooksWaiting > 0,
      "Received >15 min ago, not done",
    ),
    check("webhooks.dead", webhooksDead, webhooksDead > 0, "Gave up after retries: replay them"),
    check("refunds.stuck", refundsStuck, refundsStuck > 0, "PROCESSING for over 2 hours"),
    check("refunds.failed", refundsFailed, refundsFailed > 0, "Refused by the provider: retry"),
    check("transfers.stuck", transfersStuck, transfersStuck > 0, "Payouts INITIATED over a day"),
    check("transfers.unsent", transfersUnsent, transfersUnsent > 0, "Payouts not sent: rail down?"),
    check("reconciliation.open", openItems, openItems > 0, "Findings waiting for a person"),
    check(
      "notifications.email-failed",
      emailsFailed,
      emailsFailed > 0,
      "Emails that failed every retry",
    ),
    check(
      "notifications.failing",
      notifyFailing,
      notifyFailing > 0,
      "Events that could not be notified",
    ),
    // never run is fine on a new install; a run that stopped happening is not
    check(
      "reconciliation.last-run",
      lastRunAge === null ? 0 : Math.round(lastRunAge / MINUTE),
      lastRunAge !== null && lastRunAge > SYSTEM_LIMITS.RECONCILIATION_MAX_AGE_MS,
      "Minutes since the last completed run",
    ),
  ];
  for (const p of providers) {
    const open = Boolean(p.health.openedUntil && p.health.openedUntil > now);
    checks.push(
      check(
        `provider.${p.provider.toLowerCase()}`,
        p.health.consecutiveFailures,
        open,
        open ? "Out of routing (circuit open)" : "Calls without an answer in a row",
      ),
    );
  }

  // queues: redis may be down, which the readiness check already reports
  let queues: QueueStat[] = [];
  if (queueStats) {
    try {
      queues = await queueStats();
    } catch {
      checks.push(check("queues.reachable", 0, true, "Could not read the job queues"));
    }
  }
  for (const q of queues) {
    checks.push(
      check(
        `queue.${q.name}.failed`,
        q.failed,
        q.failed >= SYSTEM_LIMITS.QUEUE_FAILED_WARN,
        "Jobs that failed every retry",
      ),
    );
  }

  const problems = checks.filter((c) => c.status === "warn");
  return {
    status: problems.length === 0 ? ("ok" as const) : ("warn" as const),
    checkedAt: now.toISOString(),
    checks,
    queues,
    lastReconciliation: lastRun
      ? {
          id: lastRun._id.toString(),
          from: lastRun.from.toISOString(),
          to: lastRun.to.toISOString(),
          finishedAt: lastRun.finishedAt?.toISOString() ?? null,
        }
      : null,
  };
};

// logs the failing checks every few minutes. one warn line per run, so a log
// drain can alert on msg "Operations check failed". returns a stop function.
export const startWatchdog = (logger: Logger, queueStats: QueueStats, everyMs = 5 * MINUTE) => {
  const tick = async () => {
    try {
      const status = await getSystemStatus(queueStats);
      const problems = status.checks.filter((c) => c.status === "warn");
      if (problems.length > 0) {
        logger.warn(
          { problems: problems.map((p) => ({ name: p.name, value: p.value, detail: p.detail })) },
          "Operations check failed",
        );
      }
    } catch (error) {
      logger.error({ err: error }, "Operations check could not run");
    }
  };
  const timer = setInterval(() => void tick(), everyMs);
  // never keep the process alive just for this
  timer.unref();
  return () => {
    clearInterval(timer);
  };
};
