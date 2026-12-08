import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import type { Logger } from "../../src/config/logger.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { WebhookEvent } from "../../src/models/webhook-event.model.js";
import { startWatchdog, type QueueStat } from "../../src/services/system.service.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  createUserAndLogin,
  dropTestDb,
} from "../helpers/auth.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

interface Check {
  name: string;
  status: "ok" | "warn";
  value: number;
}

describe("system status (integration)", () => {
  const { files } = buildAuthTestApp();
  let queues: QueueStat[] = [];
  let queuesDown = false;
  const queueStats = () =>
    queuesDown ? Promise.reject(new Error("redis down")) : Promise.resolve(queues);
  const app: Express = createApp({
    config: testConfig({ AUTH_RATE_LIMIT_MAX: "10000", RATE_LIMIT_MAX: "10000" }),
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    paymentProviders: [],
    queueStats,
  });

  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;

  beforeAll(async () => {
    await connectTestDb();
    admin = await createUserAndLogin(app, "ADMIN");
  });
  afterAll(dropTestDb);

  const status = async () => {
    const res = await request(app)
      .get("/api/v1/admin/system-status")
      .set(bearer(admin.accessToken))
      .expect(200);
    return res.body.data as { status: string; checks: Check[]; queues: QueueStat[] };
  };
  const warnings = (checks: Check[]) =>
    checks.filter((c) => c.status === "warn").map((c) => [c.name, c.value]);

  it("is ok when nothing is waiting", async () => {
    queues = [{ name: "ledger", waiting: 0, active: 0, delayed: 0, failed: 0 }];
    const body = await status();
    expect(body.status).toBe("ok");
    expect(warnings(body.checks)).toEqual([]);
    expect(body.queues).toEqual(queues);
  });

  it("reports money that is stuck and jobs that gave up", async () => {
    // an outbox event nobody booked for an hour, and a webhook that died
    const event = await OutboxEvent.create({
      type: "payment.captured",
      aggregateType: "Payment",
      aggregateId: "p1",
    });
    await OutboxEvent.collection.updateOne(
      { _id: event._id },
      { $set: { createdAt: new Date(Date.now() - 60 * 60_000) } },
    );
    await WebhookEvent.create({
      provider: "RAZORPAY",
      eventId: "evt_dead",
      type: "payment.captured",
      object: "PAYMENT",
      payloadHash: "x".repeat(64),
      occurredAt: new Date(),
      status: "DEAD",
    });
    queues = [{ name: "webhooks", waiting: 3, active: 1, delayed: 0, failed: 2 }];

    const body = await status();
    expect(body.status).toBe("warn");
    expect(warnings(body.checks)).toEqual([
      ["outbox.stale", 1],
      ["webhooks.dead", 1],
      ["queue.webhooks.failed", 2],
    ]);
  });

  it("still answers when the queues cannot be read", async () => {
    queuesDown = true;
    const body = await status();
    expect(body.checks).toContainEqual(
      expect.objectContaining({ name: "queues.reachable", status: "warn" }),
    );
    queuesDown = false;
  });

  it("is for admins only", async () => {
    for (const role of ["CUSTOMER", "SELLER"] as const) {
      const user = await createUserAndLogin(app, role);
      await request(app)
        .get("/api/v1/admin/system-status")
        .set(bearer(user.accessToken))
        .expect(403);
    }
    await request(app).get("/api/v1/admin/system-status").expect(401);
  });

  it("logs one warn line per run while something is wrong", async () => {
    const warn = vi.fn();
    const logger = { warn, error: vi.fn() } as unknown as Logger;
    const stop = startWatchdog(logger, queueStats, 20);
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });
    stop();
    const [fields, message] = warn.mock.calls[0] as [{ problems: { name: string }[] }, string];
    expect(message).toBe("Operations check failed");
    expect(fields.problems.map((p) => p.name)).toContain("webhooks.dead");
  });
});
