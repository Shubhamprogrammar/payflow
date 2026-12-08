import type { Express } from "express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { LedgerEntry } from "../../src/models/ledger-entry.model.js";
import { LedgerJournal } from "../../src/models/ledger-journal.model.js";
import { Order } from "../../src/models/order.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { ReconciliationRun } from "../../src/models/reconciliation-run.model.js";
import { SimulatedTransfer } from "../../src/models/simulated-transfer.model.js";
import { Transfer } from "../../src/models/transfer.model.js";
import { publishOutbox } from "../../src/services/ledger.service.js";
import { buildPaymentDeps } from "../../src/services/payment-provider.service.js";
import { createPayoutSimulator } from "../../src/services/payout-simulator.js";
import { runScheduledReconciliation } from "../../src/services/reconciliation.service.js";
import { syncTransfers, type SettlementDeps } from "../../src/services/settlement.service.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  createUserAndLogin,
  dropTestDb,
} from "../helpers/auth.js";
import { buyAndPay, createShop } from "../helpers/paid-order.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000);

interface Item {
  id: string;
  kind: string;
  issue: string;
  internalId: string | null;
  providerId: string | null;
  status: string;
  providerFeePaise: number | null;
}

describe("reconciliation (integration, fake razorpay and payout simulator)", () => {
  const fake = createFakeProvider();
  const { files } = buildAuthTestApp();
  const config = testConfig({
    AUTH_RATE_LIMIT_MAX: "10000",
    RATE_LIMIT_MAX: "10000",
    SETTLEMENT_MIN_PAYOUT_PAISE: "1000",
  });
  const simulator = createPayoutSimulator(config);
  const app: Express = createApp({
    config,
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    paymentProviders: [fake.provider],
    payoutSimulator: simulator,
  });
  const deps: SettlementDeps = {
    ...buildPaymentDeps(config, silentLogger, [fake.provider]),
    simulator,
  };

  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;

  beforeAll(async () => {
    await connectTestDb();
    admin = await createUserAndLogin(app, "ADMIN");
  });
  afterAll(dropTestDb);
  beforeEach(() => {
    fake.behaviour.reads = "ok";
    fake.extraSettlementItems.length = 0;
  });

  const paidOrder = async (publish = true) => {
    const shop = await createShop(app, `Shop ${randomUUID().slice(0, 6)}`);
    const lamp = await shop.lamp(5);
    const paid = await buyAndPay(app, fake, [{ productId: lamp.id, sku: lamp.sku }]);
    if (publish) expect((await publishOutbox()).failed).toBe(0);
    return { ...paid, shop };
  };

  // one window around now; every test's records fall inside it
  const runNow = (
    window = { from: new Date(Date.now() - HOUR), to: new Date(Date.now() + HOUR) },
  ) =>
    request(app)
      .post("/api/v1/reconciliation/runs")
      .set(bearer(admin.accessToken))
      .send({ from: window.from.toISOString(), to: window.to.toISOString() });

  const itemsOf = async (runId: string) => {
    const res = await request(app)
      .get(`/api/v1/reconciliation/items?runId=${runId}&limit=100`)
      .set(bearer(admin.accessToken))
      .expect(200);
    return res.body.data as Item[];
  };

  const reprocess = (id: string) =>
    request(app)
      .post(`/api/v1/reconciliation/items/${id}/reprocess`)
      .set(bearer(admin.accessToken));

  it("finds nothing when our books and the provider agree", async () => {
    await paidOrder();
    const run = await runNow().expect(201);
    expect(run.body.data).toMatchObject({
      trigger: "MANUAL",
      status: "COMPLETED",
      issues: {},
      errors: [],
    });
    expect(run.body.data.checked.PAYMENT).toBeGreaterThanOrEqual(1);
    expect(await itemsOf(run.body.data.id as string)).toEqual([]);
    expect(await AuditLog.countDocuments({ action: "reconciliation.run" })).toBe(1);
  });

  it("finds captured money with no journal, and reprocessing posts it", async () => {
    const { paymentId } = await paidOrder(false);
    const run = await runNow().expect(201);
    const items = await itemsOf(run.body.data.id as string);
    const missing = items.find((i) => i.internalId === paymentId);
    expect(missing).toMatchObject({ kind: "PAYMENT", issue: "MISSING_JOURNAL", status: "OPEN" });

    const fixed = await reprocess(missing?.id ?? "").expect(200);
    expect(fixed.body.data.reprocessResult).toMatch(/^Outbox published: \d+ journals posted/);
    expect(await LedgerJournal.countDocuments({ key: `CAPTURE:${paymentId}` })).toBe(1);

    const again = await runNow().expect(201);
    expect((await itemsOf(again.body.data.id as string)).map((i) => i.issue)).toEqual([]);
  });

  it("books a fee the provider reported only in its settlement report, once", async () => {
    const { paymentId, providerPaymentId } = await paidOrder(false);
    // as if the provider gave no fee at capture (stripe in another currency)
    await OutboxEvent.collection.updateMany(
      { aggregateId: paymentId },
      { $set: { "payload.feePaise": null } },
    );
    expect((await publishOutbox()).failed).toBe(0);
    expect(await LedgerJournal.countDocuments({ key: `GATEWAY_FEE:${providerPaymentId}` })).toBe(0);

    const run = await runNow().expect(201);
    const [fee] = (await itemsOf(run.body.data.id as string)).filter(
      (i) => i.issue === "FEE_MISMATCH",
    );
    const providerFee = fake.payments.get(providerPaymentId ?? "")?.feePaise;
    expect(fee).toMatchObject({ providerId: providerPaymentId, providerFeePaise: providerFee });

    const fixed = await reprocess(fee?.id ?? "").expect(200);
    expect(fixed.body.data.reprocessResult).toBe(`Fee ${providerFee ?? 0} booked`);
    const journal = await LedgerJournal.findOne({ key: `GATEWAY_FEE:${providerPaymentId}` });
    expect(journal?.totalPaise).toBe(providerFee);

    // reprocessing again cannot book it twice
    await reprocess(fee?.id ?? "").expect(200);
    expect(await LedgerJournal.countDocuments({ key: `GATEWAY_FEE:${providerPaymentId}` })).toBe(1);
    const clean = await runNow().expect(201);
    expect((await itemsOf(clean.body.data.id as string)).map((i) => i.issue)).toEqual([]);

    // a fee that differs from the one booked needs a person
    const booked = fake.payments.get(providerPaymentId ?? "");
    if (booked) booked.feePaise = (booked.feePaise ?? 0) + 100;
    const differs = await runNow().expect(201);
    const [wrong] = await itemsOf(differs.body.data.id as string);
    expect(wrong?.issue).toBe("FEE_MISMATCH");
    await reprocess(wrong?.id ?? "").expect(409);
    if (booked) booked.feePaise = (booked.feePaise ?? 0) - 100;
  });

  it("files money we have no record of for a person to investigate and resolve", async () => {
    fake.extraSettlementItems.push({
      type: "PAYMENT",
      entityId: "pay_GHOST0000001",
      amountPaise: 12_345,
      feePaise: 291,
      currency: "INR",
      settled: true,
      settlementId: "setl_FAKE",
      createdAt: new Date(),
    });
    const run = await runNow().expect(201);
    const [ghost] = await itemsOf(run.body.data.id as string);
    expect(ghost).toMatchObject({
      kind: "PAYMENT",
      issue: "MISSING_INTERNAL",
      providerId: "pay_GHOST0000001",
      internalId: null,
    });
    // nothing automatic can be done about money we know nothing of
    await reprocess(ghost?.id ?? "").expect(409);

    const resolve = (body: object) =>
      request(app)
        .post(`/api/v1/reconciliation/items/${ghost?.id ?? ""}/resolve`)
        .set(bearer(admin.accessToken))
        .send(body);
    await resolve({ status: "RESOLVED", note: "x" }).expect(400);
    const done = await resolve({
      status: "RESOLVED",
      note: "Test payment from the dashboard, refunded by hand",
    }).expect(200);
    expect(done.body.data).toMatchObject({
      status: "RESOLVED",
      resolvedBy: admin.userId,
      note: "Test payment from the dashboard, refunded by hand",
    });
    await resolve({ status: "IGNORED", note: "Second look" }).expect(409);
    await reprocess(ghost?.id ?? "").expect(409);
    expect(await AuditLog.countDocuments({ action: "reconciliation.resolved" })).toBe(1);

    const open = await request(app)
      .get("/api/v1/reconciliation/items?status=OPEN&issue=MISSING_INTERNAL")
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(open.body.data.map((i: Item) => i.id)).not.toContain(ghost?.id);
  });

  it("flags a gateway settlement that is late", async () => {
    fake.extraSettlementItems.push({
      type: "PAYMENT",
      entityId: "pay_LATE00000001",
      amountPaise: 5_000,
      feePaise: 118,
      currency: "INR",
      settled: false,
      settlementId: null,
      createdAt: new Date(Date.now() - 7 * DAY),
    });
    const run = await runNow({
      from: new Date(Date.now() - 10 * DAY),
      to: new Date(Date.now() + HOUR),
    }).expect(201);
    const items = await itemsOf(run.body.data.id as string);
    expect(items).toContainEqual(
      expect.objectContaining({
        kind: "SETTLEMENT",
        issue: "DELAYED",
        providerId: "pay_LATE00000001",
      }),
    );
  });

  it("compares payouts with the rail: wrong amount, unknown transfer, reversed after settling", async () => {
    // a seller paid out through the simulator
    const { orderId } = await paidOrder();
    const order = await Order.findById(orderId).lean();
    await LedgerEntry.collection.updateMany(
      { sellerId: order?.sellerId },
      { $set: { postedAt: new Date(Date.now() - 40 * DAY) } },
    );
    await request(app)
      .post("/api/v1/settlements")
      .set(bearer(admin.accessToken))
      .set("Idempotency-Key", randomUUID())
      .expect(201);
    await syncTransfers(deps, minutesFromNow(3));
    await syncTransfers(deps, minutesFromNow(6));
    const transfer = await Transfer.findOne({ sellerId: order?.sellerId });
    expect(transfer?.status).toBe("SETTLED");
    const transferId = transfer?._id.toString() ?? "";

    // the rail disagrees on the amount, and holds a transfer we never made
    await SimulatedTransfer.updateOne({ receipt: transferId }, { $inc: { amountPaise: 1 } });
    await SimulatedTransfer.create({
      providerTransferId: "sim_trf_GHOST",
      receipt: "GHOST",
      amountPaise: 9_999,
      currency: "INR",
      status: "PROCESSED",
    });
    const run = await runNow().expect(201);
    const items = (await itemsOf(run.body.data.id as string)).filter((i) => i.kind === "TRANSFER");
    expect(items.map((i) => [i.issue, i.internalId ?? i.providerId]).sort()).toEqual(
      [
        ["AMOUNT_MISMATCH", transferId],
        ["UNMATCHED_TRANSFER", "sim_trf_GHOST"],
      ].sort(),
    );
    await SimulatedTransfer.updateOne({ receipt: transferId }, { $inc: { amountPaise: -1 } });

    // pulled back after it settled: found, and reprocessing books the reversal
    await simulator.reverseTransfer(transfer?.providerTransferId ?? "");
    const later = await runNow().expect(201);
    const reversed = (await itemsOf(later.body.data.id as string)).find(
      (i) => i.internalId === transferId,
    );
    expect(reversed).toMatchObject({ issue: "STATUS_MISMATCH" });
    const fixed = await reprocess(reversed?.id ?? "").expect(200);
    expect(fixed.body.data.reprocessResult).toBe("Transfer synced: REVERSED");
    expect(await LedgerJournal.countDocuments({ key: `PAYOUT_REVERSED:${transferId}` })).toBe(1);
  });

  it("finishes a run with the provider down and says what it could not check", async () => {
    await paidOrder();
    fake.behaviour.reads = "down";
    const run = await runNow().expect(201);
    expect(run.body.data.status).toBe("COMPLETED");
    expect(run.body.data.errors).toEqual([expect.stringMatching(/^RAZORPAY: /)]);
  });

  it("runs one reconciliation at a time, and recovers from a crashed one", async () => {
    const stuck = await ReconciliationRun.create({
      from: new Date(Date.now() - DAY),
      to: new Date(),
      trigger: "MANUAL",
      status: "RUNNING",
      startedAt: new Date(),
    });
    await runNow().expect(409);
    // a run left RUNNING by a process that died long ago is closed and replaced
    await ReconciliationRun.collection.updateOne(
      { _id: stuck._id },
      { $set: { startedAt: new Date(Date.now() - 2 * HOUR) } },
    );
    await runNow().expect(201);
    expect(await ReconciliationRun.findById(stuck._id).lean()).toMatchObject({
      status: "FAILED",
      failures: ["Stopped: the process ended"],
    });

    // the daily job covers the last 25 hours
    const now = new Date();
    const scheduled = await runScheduledReconciliation(deps, now);
    expect(scheduled).toMatchObject({ trigger: "SCHEDULED", status: "COMPLETED" });
    expect(new Date(scheduled.to).getTime() - new Date(scheduled.from).getTime()).toBe(25 * HOUR);
    const listed = await request(app)
      .get("/api/v1/reconciliation/runs")
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(listed.body.data[0].id).toBe(scheduled.id);
  });

  it("validates the window and keeps reconciliation to admins", async () => {
    const now = Date.now();
    await runNow({ from: new Date(now), to: new Date(now - HOUR) }).expect(400);
    await runNow({ from: new Date(now - 40 * DAY), to: new Date(now) }).expect(400);
    const seller = await createUserAndLogin(app, "SELLER");
    const customer = await createUserAndLogin(app, "CUSTOMER");
    for (const user of [seller, customer]) {
      await request(app)
        .get("/api/v1/reconciliation/runs")
        .set(bearer(user.accessToken))
        .expect(403);
      await request(app)
        .post("/api/v1/reconciliation/runs")
        .set(bearer(user.accessToken))
        .send({ from: new Date(now - HOUR).toISOString(), to: new Date(now).toISOString() })
        .expect(403);
    }
  });
});
