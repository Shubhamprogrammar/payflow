import type { Express } from "express";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { LedgerEntry } from "../../src/models/ledger-entry.model.js";
import { LedgerJournal } from "../../src/models/ledger-journal.model.js";
import { Order } from "../../src/models/order.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { Settlement } from "../../src/models/settlement.model.js";
import { SimulatedTransfer } from "../../src/models/simulated-transfer.model.js";
import { Transfer } from "../../src/models/transfer.model.js";
import { checkIntegrity, publishOutbox } from "../../src/services/ledger.service.js";
import { buildPaymentDeps } from "../../src/services/payment-provider.service.js";
import { createPayoutSimulator } from "../../src/services/payout-simulator.js";
import {
  getSellerPayouts,
  runScheduledSettlement,
  syncTransfers,
  type SettlementDeps,
} from "../../src/services/settlement.service.js";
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
const MINUTE = 60_000;
const minutesFromNow = (n: number) => new Date(Date.now() + n * MINUTE);

describe("settlements (integration, payout simulator and fake route)", () => {
  const fake = createFakeProvider();
  const { files } = buildAuthTestApp();
  const env = {
    AUTH_RATE_LIMIT_MAX: "10000",
    RATE_LIMIT_MAX: "10000",
    SETTLEMENT_MIN_PAYOUT_PAISE: "1000",
  };
  const config = testConfig(env);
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

  // the same database, paying over razorpay route (the fake) instead
  const routeConfig = testConfig({
    ...env,
    SETTLEMENT_PROVIDER: "RAZORPAY_ROUTE",
    RAZORPAY_KEY_ID: "rzp_test_settlements",
    RAZORPAY_KEY_SECRET: "test_secret_value",
  });
  const routeSimulator = createPayoutSimulator(routeConfig);
  const routeApp: Express = createApp({
    config: routeConfig,
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    paymentProviders: [fake.provider],
    payoutSimulator: routeSimulator,
  });
  const routeDeps: SettlementDeps = {
    ...buildPaymentDeps(routeConfig, silentLogger, [fake.provider]),
    simulator: routeSimulator,
  };

  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;
  let customer: Awaited<ReturnType<typeof createUserAndLogin>>;

  beforeAll(async () => {
    await connectTestDb();
    admin = await createUserAndLogin(app, "ADMIN");
    customer = await createUserAndLogin(app, "CUSTOMER");
  });
  afterAll(dropTestDb);
  beforeEach(() => {
    simulator.behaviour.transfer = "ok";
    simulator.behaviour.outcome = "PROCESSED";
    fake.behaviour.transfer = "ok";
    fake.behaviour.transferStatus = "PENDING";
  });

  // a seller with one paid, booked order. `available` moves the booking out of
  // the refund window (the ledger is append-only in the app, so the test edits
  // the dates through the driver).
  const sellerWithEarnings = async (available = true) => {
    const shop = await createShop(app, `Shop ${randomUUID().slice(0, 6)}`);
    const lamp = await shop.lamp(5);
    const paid = await buyAndPay(app, fake, [{ productId: lamp.id, sku: lamp.sku }]);
    expect((await publishOutbox()).failed).toBe(0);
    const order = await Order.findById(paid.orderId).lean();
    if (!order) throw new Error("no order");
    const sellerId = order.sellerId.toString();
    if (available) {
      await LedgerEntry.collection.updateMany(
        { sellerId: order.sellerId },
        { $set: { postedAt: new Date(Date.now() - 40 * DAY) } },
      );
    }
    return { shop, sellerId, owed: await payable(sellerId) };
  };

  // what the ledger says we owe a seller (credits - debits on SELLER_PAYABLE)
  const payable = async (sellerId: string) => {
    const lines = await LedgerEntry.find({
      sellerId,
      accountCode: "SELLER_PAYABLE",
    }).lean();
    return lines.reduce(
      (sum, l) => sum + (l.side === "CREDIT" ? l.amountPaise : -l.amountPaise),
      0,
    );
  };

  const journalKinds = async (transferId: string) =>
    (await LedgerJournal.find({ sourceId: transferId }).sort({ _id: 1 }).lean()).map((j) => j.kind);

  const transferOf = (sellerId: string) => Transfer.findOne({ sellerId }).sort({ _id: -1 });

  const runBatch = (target: Express = app, key: string = randomUUID()) =>
    request(target)
      .post("/api/v1/settlements")
      .set(bearer(admin.accessToken))
      .set("Idempotency-Key", key)
      .send({});

  const adminSync = (transferId: string, target: Express = app) =>
    request(target)
      .post(`/api/v1/settlements/transfers/${transferId}/sync`)
      .set(bearer(admin.accessToken));

  // ---------- the happy path ----------

  it("keeps earnings pending in the refund window, then pays them and books every step", async () => {
    const pending = await sellerWithEarnings(false);
    const preview = await request(app)
      .get("/api/v1/settlements/preview")
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(preview.body.data.skipped).toContainEqual(
      expect.objectContaining({ sellerId: pending.sellerId, reason: "NOTHING_AVAILABLE" }),
    );
    const notYet = await getSellerPayouts(pending.sellerId, deps);
    expect(notYet.earnings[0]).toMatchObject({
      pendingPaise: pending.owed,
      availablePaise: 0,
    });

    const { sellerId, owed, shop } = await sellerWithEarnings();
    expect(owed).toBeGreaterThan(0);
    const before = await getSellerPayouts(sellerId, deps);
    expect(before.earnings[0]).toMatchObject({ availablePaise: owed, pendingPaise: 0 });

    const batch = await runBatch().expect(201);
    expect(batch.body.data.transfers).toEqual([
      expect.objectContaining({
        sellerId,
        amountPaise: owed,
        rail: "SIMULATOR",
        status: "INITIATED",
        providerTransferId: expect.stringMatching(/^sim_trf_/) as unknown,
      }),
    ]);
    // the still-pending seller is not paid
    expect(batch.body.data.skipped).toContainEqual(
      expect.objectContaining({ sellerId: pending.sellerId, reason: "NOTHING_AVAILABLE" }),
    );
    const transferId = batch.body.data.transfers[0].id as string;
    // sent but not yet moved: still owed, and in transit
    expect(await payable(sellerId)).toBe(owed);
    const inTransit = await getSellerPayouts(sellerId, deps);
    expect(inTransit.earnings[0]).toMatchObject({ inTransitPaise: owed, availablePaise: 0 });

    // the verify job: the rail processed it, and later settled it to the bank
    await syncTransfers(deps, minutesFromNow(3));
    expect((await Transfer.findById(transferId))?.status).toBe("PROCESSED");
    expect(await payable(sellerId)).toBe(0);
    await syncTransfers(deps, minutesFromNow(6));
    expect((await Transfer.findById(transferId))?.status).toBe("SETTLED");

    expect(await journalKinds(transferId)).toEqual(["PAYOUT_INITIATED", "PAYOUT_PROCESSED"]);
    // the seller is notified once (notification job)
    expect(
      await OutboxEvent.countDocuments({ type: "payout.processed", aggregateId: transferId }),
    ).toBe(1);
    const after = await getSellerPayouts(sellerId, deps);
    expect(after.earnings[0]).toMatchObject({
      balancePaise: 0,
      inTransitPaise: 0,
      availablePaise: 0,
      paidOutPaise: owed,
    });
    const settlement = await request(app)
      .get(`/api/v1/settlements/${batch.body.data.id as string}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(settlement.body.data).toMatchObject({
      status: "COMPLETED",
      counts: { SETTLED: 1 },
      totals: [{ currency: "INR", amountPaise: owed, transfers: 1 }],
    });
    expect((await checkIntegrity()).ok).toBe(true);

    // the seller sees the payout; nobody else does
    const mine = await request(app)
      .get("/api/v1/settlements/mine")
      .set(bearer(shop.seller.accessToken))
      .expect(200);
    expect(mine.body.data.map((t: { id: string }) => t.id)).toEqual([transferId]);
    const other = await request(app)
      .get("/api/v1/settlements/mine")
      .set(bearer((await createShop(app, "Other Shop")).seller.accessToken))
      .expect(200);
    expect(other.body.data).toEqual([]);
  });

  // ---------- duplicate execution ----------

  it("runs the scheduled batch of a day once, however often the job fires", async () => {
    const { sellerId } = await sellerWithEarnings();
    const now = new Date();
    const runs = await Promise.all([1, 2, 3].map(() => runScheduledSettlement(deps, now)));
    expect(new Set(runs.map((r) => r.settlementId)).size).toBe(1);
    // a retry later the same day changes nothing
    const again = await runScheduledSettlement(deps, new Date(now.getTime() + MINUTE));
    expect(again.settlementId).toBe(runs[0]?.settlementId);

    expect(
      await Settlement.countDocuments({ key: mongoose.trusted({ $regex: /^SCHEDULED:/ }) }),
    ).toBe(1);
    const transfers = await Transfer.find({ sellerId }).lean();
    expect(transfers).toHaveLength(1);
    const transferId = transfers[0]?._id.toString() ?? "";
    expect(await journalKinds(transferId)).toEqual(["PAYOUT_INITIATED"]);
    expect(await SimulatedTransfer.countDocuments({ receipt: transferId })).toBe(1);
  });

  it("never pays a seller twice from concurrent manual batches, and replays the same key", async () => {
    const { sellerId, owed } = await sellerWithEarnings();
    const results = await Promise.all([runBatch(), runBatch(), runBatch()]);
    for (const r of results) expect([201, 409]).toContain(r.status);
    const transfers = await Transfer.find({ sellerId }).lean();
    expect(transfers).toHaveLength(1);
    expect(transfers[0]?.amountPaise).toBe(owed);

    // a batch made while the payout is open skips the seller
    const later = await runBatch().expect(201);
    expect(later.body.data.skipped).toContainEqual(
      expect.objectContaining({ sellerId, reason: "PAYOUT_IN_PROGRESS" }),
    );

    // a double click with the same key returns the first answer
    const key = randomUUID();
    const first = await runBatch(app, key).expect(201);
    const second = await runBatch(app, key).expect(201);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect(second.body.data.id).toBe(first.body.data.id);
    // and a batch without a key is refused
    await request(app).post("/api/v1/settlements").set(bearer(admin.accessToken)).expect(400);
    await syncTransfers(deps, minutesFromNow(3));
  });

  // ---------- the rail misbehaving ----------

  it("finds a transfer whose reply was lost by our receipt, without sending it again", async () => {
    const { sellerId } = await sellerWithEarnings();
    simulator.behaviour.transfer = "lost-reply";
    await runBatch().expect(201);
    const sent = await transferOf(sellerId);
    expect(sent).toMatchObject({
      status: "INITIATED",
      providerTransferId: null,
      lastError: { code: "NO_ANSWER" },
    });

    simulator.behaviour.transfer = "ok";
    await syncTransfers(deps, minutesFromNow(3));
    const found = await transferOf(sellerId);
    // linked to the rail's record, not sent again
    expect(found).toMatchObject({ status: "INITIATED", submitAttempts: 1, lastError: null });
    expect(found?.providerTransferId).toBe(`sim_trf_${found?._id.toString() ?? ""}`);
    await syncTransfers(deps, minutesFromNow(6));
    expect((await transferOf(sellerId))?.status).toBe("PROCESSED");
    expect(await SimulatedTransfer.countDocuments({ receipt: found?._id.toString() })).toBe(1);
  });

  it("sends again after a timeout once the rail clearly has nothing, then gives up", async () => {
    const first = await sellerWithEarnings();
    simulator.behaviour.transfer = "timeout";
    await runBatch().expect(201);
    const stuck = await transferOf(first.sellerId);
    expect(stuck).toMatchObject({ status: "INITIATED", submitAttempts: 1 });
    expect(await SimulatedTransfer.countDocuments({ receipt: stuck?._id.toString() })).toBe(0);

    // too soon to send again
    await syncTransfers(deps, minutesFromNow(1));
    expect((await transferOf(first.sellerId))?.submitAttempts).toBe(1);

    simulator.behaviour.transfer = "ok";
    await syncTransfers(deps, minutesFromNow(3));
    expect(await transferOf(first.sellerId)).toMatchObject({
      status: "INITIATED",
      submitAttempts: 2,
    });
    await syncTransfers(deps, minutesFromNow(6));
    expect((await transferOf(first.sellerId))?.status).toBe("PROCESSED");

    // a rail that never answers: failed after the last automatic send, money owed again
    const second = await sellerWithEarnings();
    simulator.behaviour.transfer = "timeout";
    await runBatch().expect(201);
    for (let i = 1; i <= 5; i += 1) await syncTransfers(deps, minutesFromNow(3 * i));
    const gaveUp = await transferOf(second.sellerId);
    expect(gaveUp).toMatchObject({
      status: "FAILED",
      submitAttempts: 5,
      lastError: { code: "NOT_SUBMITTED" },
    });
    expect(await journalKinds(gaveUp?._id.toString() ?? "")).toEqual([
      "PAYOUT_INITIATED",
      "PAYOUT_FAILED",
    ]);
    expect(await payable(second.sellerId)).toBe(second.owed);
  });

  it("fails a refused or failed payout and offers the money again", async () => {
    const refused = await sellerWithEarnings();
    simulator.behaviour.transfer = "reject";
    await runBatch().expect(201);
    expect(await transferOf(refused.sellerId)).toMatchObject({
      status: "FAILED",
      lastError: { code: "REJECTED" },
    });

    const failed = await sellerWithEarnings();
    simulator.behaviour.outcome = "FAILED";
    await runBatch().expect(201);
    await syncTransfers(deps, minutesFromNow(3));
    const t = await transferOf(failed.sellerId);
    expect(t?.status).toBe("FAILED");
    expect(await journalKinds(t?._id.toString() ?? "")).toEqual([
      "PAYOUT_INITIATED",
      "PAYOUT_FAILED",
    ]);
    expect(
      await OutboxEvent.countDocuments({ type: "payout.failed", aggregateId: t?._id.toString() }),
    ).toBe(1);

    // both sellers are owed and can be paid in the next batch
    simulator.behaviour.outcome = "PROCESSED";
    for (const s of [refused, failed]) {
      const view = await getSellerPayouts(s.sellerId, deps);
      expect(view.earnings[0]).toMatchObject({ availablePaise: s.owed, paidOutPaise: 0 });
    }
    const next = await runBatch().expect(201);
    const paid = (next.body.data.transfers as { sellerId: string }[]).map((x) => x.sellerId);
    expect(paid).toEqual(expect.arrayContaining([refused.sellerId, failed.sellerId]));
    await syncTransfers(deps, minutesFromNow(3));
    expect((await checkIntegrity()).ok).toBe(true);
  });

  it("books a payout that came back, before and after it settled", async () => {
    const processed = await sellerWithEarnings();
    await runBatch().expect(201);
    await syncTransfers(deps, minutesFromNow(3));
    const t1 = await transferOf(processed.sellerId);
    expect(t1?.status).toBe("PROCESSED");
    await simulator.reverseTransfer(t1?.providerTransferId ?? "");
    const synced = await adminSync(t1?._id.toString() ?? "").expect(200);
    expect(synced.body.data.status).toBe("REVERSED");
    expect(await journalKinds(t1?._id.toString() ?? "")).toEqual([
      "PAYOUT_INITIATED",
      "PAYOUT_PROCESSED",
      "PAYOUT_REVERSED",
    ]);
    expect(await payable(processed.sellerId)).toBe(processed.owed);

    // settled to the bank, then pulled back: only an admin sync or
    // reconciliation looks at a settled transfer again
    const settled = await sellerWithEarnings();
    await runBatch().expect(201);
    await syncTransfers(deps, minutesFromNow(3));
    await syncTransfers(deps, minutesFromNow(6));
    const t2 = await transferOf(settled.sellerId);
    expect(t2?.status).toBe("SETTLED");
    await simulator.reverseTransfer(t2?.providerTransferId ?? "");
    await syncTransfers(deps, minutesFromNow(9));
    expect((await transferOf(settled.sellerId))?.status).toBe("SETTLED");
    await adminSync(t2?._id.toString() ?? "").expect(200);
    expect((await transferOf(settled.sellerId))?.status).toBe("REVERSED");
    expect(await payable(settled.sellerId)).toBe(settled.owed);
    expect((await checkIntegrity()).ok).toBe(true);
  });

  // ---------- admin controls ----------

  it("holds and releases a seller's payouts, with an audit trail", async () => {
    const { sellerId, owed } = await sellerWithEarnings();
    await request(app)
      .post(`/api/v1/settlements/sellers/${sellerId}/hold`)
      .set(bearer(admin.accessToken))
      .send({ reason: "x" })
      .expect(400);
    const held = await request(app)
      .post(`/api/v1/settlements/sellers/${sellerId}/hold`)
      .set(bearer(admin.accessToken))
      .send({ reason: "Chargeback under review" })
      .expect(200);
    expect(held.body.data.payoutHold.reason).toBe("Chargeback under review");
    expect(held.body.data.earnings[0]).toMatchObject({ heldPaise: owed, availablePaise: 0 });

    const skipped = await runBatch().expect(201);
    expect(skipped.body.data.skipped).toContainEqual(
      expect.objectContaining({ sellerId, reason: "ON_HOLD" }),
    );
    expect(await Transfer.countDocuments({ sellerId })).toBe(0);

    await request(app)
      .post(`/api/v1/settlements/sellers/${sellerId}/release`)
      .set(bearer(admin.accessToken))
      .expect(200);
    await request(app)
      .post(`/api/v1/settlements/sellers/${sellerId}/release`)
      .set(bearer(admin.accessToken))
      .expect(409);
    const paid = await runBatch().expect(201);
    expect(paid.body.data.transfers).toContainEqual(
      expect.objectContaining({ sellerId, amountPaise: owed }),
    );
    const actions = (await AuditLog.find({ targetId: sellerId }).lean()).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(["settlement.payouts_held", "settlement.payouts_released"]),
    );
    await syncTransfers(deps, minutesFromNow(3));
  });

  it("keeps settlements to admins and payout history to the seller", async () => {
    const { shop } = await sellerWithEarnings(false);
    for (const path of ["/", "/preview", "/transfers"]) {
      await request(app)
        .get(`/api/v1/settlements${path}`)
        .set(bearer(shop.seller.accessToken))
        .expect(403);
    }
    await request(app)
      .get("/api/v1/settlements/mine")
      .set(bearer(customer.accessToken))
      .expect(403);
    await request(app)
      .post("/api/v1/settlements")
      .set(bearer(shop.seller.accessToken))
      .set("Idempotency-Key", randomUUID())
      .expect(403);
    await request(app).get("/api/v1/settlements").expect(401);
  });

  // ---------- razorpay route ----------

  it("pays over route only to sellers with a linked account", async () => {
    const { sellerId, owed } = await sellerWithEarnings();
    const without = await runBatch(routeApp).expect(201);
    expect(without.body.data.skipped).toContainEqual(
      expect.objectContaining({ sellerId, reason: "NO_PAYOUT_ACCOUNT" }),
    );

    const account = (body: object) =>
      request(routeApp)
        .put(`/api/v1/settlements/sellers/${sellerId}/payout-account`)
        .set(bearer(admin.accessToken))
        .send(body);
    await account({ routeAccountId: "not-an-account" }).expect(400);
    await account({ routeAccountId: "acc_TESTLINKED01" }).expect(200);

    const transfersBefore = fake.calls.transfer;
    const batch = await runBatch(routeApp).expect(201);
    const mine = (batch.body.data.transfers as { sellerId: string; id: string }[]).find(
      (t) => t.sellerId === sellerId,
    );
    expect(mine).toMatchObject({
      rail: "RAZORPAY_ROUTE",
      accountId: "acc_TESTLINKED01",
      amountPaise: owed,
      status: "INITIATED",
    });
    expect(fake.calls.transfer).toBeGreaterThan(transfersBefore);
    const sent = await Transfer.findById(mine?.id);
    const providerTransferId = sent?.providerTransferId ?? "";
    expect(fake.transfers.get(providerTransferId)?.receipt).toBe(mine?.id);

    // route processes it and settles it to the linked account's bank
    fake.settleTransfer(providerTransferId, "PROCESSED", true);
    const synced = await adminSync(mine?.id ?? "", routeApp).expect(200);
    expect(synced.body.data.status).toBe("SETTLED");
    expect(await payable(sellerId)).toBe(0);
    expect((await checkIntegrity()).ok).toBe(true);
  });

  it("leaves a transfer unsent while its rail is not configured, and lets an admin cancel it", async () => {
    const { sellerId, owed } = await sellerWithEarnings();
    await request(routeApp)
      .put(`/api/v1/settlements/sellers/${sellerId}/payout-account`)
      .set(bearer(admin.accessToken))
      .send({ routeAccountId: "acc_TESTLINKED02" })
      .expect(200);
    // route without razorpay keys: the batch is made, nothing is sent
    const noRail: SettlementDeps = {
      ...buildPaymentDeps(routeConfig, silentLogger, []),
      simulator: routeSimulator,
    };
    await runScheduledSettlement(noRail, new Date(Date.now() + DAY));
    const waiting = await transferOf(sellerId);
    expect(waiting).toMatchObject({ status: "CALCULATED", amountPaise: owed });
    expect(await journalKinds(waiting?._id.toString() ?? "")).toEqual([]);

    const id = waiting?._id.toString() ?? "";
    const cancelled = await request(routeApp)
      .post(`/api/v1/settlements/transfers/${id}/cancel`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(cancelled.body.data).toMatchObject({
      status: "FAILED",
      lastError: { code: "CANCELLED" },
    });
    await request(routeApp)
      .post(`/api/v1/settlements/transfers/${id}/cancel`)
      .set(bearer(admin.accessToken))
      .expect(409);
    // nothing was booked, and the money is still owed
    expect(await journalKinds(id)).toEqual([]);
    expect(await payable(sellerId)).toBe(owed);
    const view = await getSellerPayouts(sellerId, routeDeps);
    expect(view.earnings[0]?.availablePaise).toBe(owed);
  });
});
