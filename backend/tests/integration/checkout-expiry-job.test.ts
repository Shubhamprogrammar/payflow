import { randomUUID } from "node:crypto";
import type { Queue, Worker } from "bullmq";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createQueueConnection } from "../../src/config/redis.js";
import {
  createCheckoutExpiryQueue,
  scheduleCheckoutExpiry,
  startCheckoutExpiryWorker,
} from "../../src/jobs/checkout-expiry.job.js";
import { Checkout } from "../../src/models/checkout.model.js";
import { connectTestDb, dropTestDb } from "../helpers/auth.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

const redisUrl = inject("redisUrl");

// the real queue and worker against redis (TEST_REDIS_URL), with a throwaway
// prefix so a developer's own queue is never touched
describe.skipIf(!redisUrl)("checkout expiry job (bullmq + redis)", () => {
  const connections = [
    createQueueConnection(redisUrl ?? "", "payflow-test-queue"),
    createQueueConnection(redisUrl ?? "", "payflow-test-worker"),
  ] as const;
  let queue: ReturnType<typeof createCheckoutExpiryQueue>;
  let worker: Worker;

  beforeAll(async () => {
    await connectTestDb();
    queue = createCheckoutExpiryQueue(connections[0], `payflow-test-${randomUUID().slice(0, 8)}`);
    worker = await startCheckoutExpiryWorker(queue, connections[1], silentLogger, {
      config: testConfig(),
      logger: silentLogger,
      providers: new Map(),
    });
  });

  afterAll(async () => {
    await worker.close();
    await (queue as Queue).obliterate({ force: true });
    await queue.close();
    await Promise.all(connections.map((c) => c.quit()));
    await dropTestDb();
  });

  const openCheckout = (expiresAt: Date) =>
    Checkout.create({
      userId: new mongoose.Types.ObjectId(),
      status: "PENDING_PAYMENT",
      currency: "INR",
      totals: {
        itemsSubtotalPaise: 0,
        discountPaise: 0,
        shippingPaise: 0,
        totalPaise: 0,
        taxPaise: 0,
        commissionPaise: 0,
        sellerNetPaise: 0,
      },
      expiresAt,
    });

  const waitForStatus = async (id: string, status: string, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await Checkout.findById(id))?.status === status) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  };

  it("expires a checkout when its delayed job runs, once even if scheduled twice", async () => {
    const checkout = await openCheckout(new Date(Date.now() + 300));
    const schedule = scheduleCheckoutExpiry(queue);
    await schedule(checkout._id.toString(), checkout.expiresAt);
    await schedule(checkout._id.toString(), checkout.expiresAt);
    // the same job id: bullmq kept one job. (only "expire" jobs are counted: the
    // worker's repeating sweep jobs sit in the delayed list too, depending on timing)
    const delayed = await queue.getDelayed();
    expect(delayed.filter((j) => j.name === "expire").map((j) => j.id)).toEqual([
      `expire-${checkout._id.toString()}`,
    ]);

    expect(await waitForStatus(checkout._id.toString(), "EXPIRED")).toBe(true);
  });

  it("the sweep job expires checkouts whose job was never queued", async () => {
    const checkout = await openCheckout(new Date(Date.now() - 1_000));
    await queue.add("sweep", { checkoutId: "" });
    expect(await waitForStatus(checkout._id.toString(), "EXPIRED")).toBe(true);
  });
});
