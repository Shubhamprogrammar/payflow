import type { Express } from "express";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { LedgerEntry } from "../../src/models/ledger-entry.model.js";
import { LedgerJournal } from "../../src/models/ledger-journal.model.js";
import { Order } from "../../src/models/order.model.js";
import { OutboxEvent } from "../../src/models/outbox-event.model.js";
import { SellerBalance } from "../../src/models/seller-balance.model.js";
import { checkIntegrity, publishOutbox } from "../../src/services/ledger.service.js";
import { buildPaymentDeps } from "../../src/services/payment-provider.service.js";
import { syncRefunds } from "../../src/services/refund.service.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  createUserAndLogin,
  dropTestDb,
} from "../helpers/auth.js";
import { ADDRESS, buyAndPay, createShop } from "../helpers/paid-order.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
import { silentLogger, testConfig } from "../helpers/test-app.js";

interface Line {
  accountCode: string;
  side: "DEBIT" | "CREDIT";
  amountPaise: number;
  sellerId: string | null;
  orderId: string | null;
}

// net per account code, debit-positive
const net = (lines: Line[]) => {
  const out: Record<string, number> = {};
  for (const l of lines) {
    out[l.accountCode] =
      (out[l.accountCode] ?? 0) + (l.side === "DEBIT" ? l.amountPaise : -l.amountPaise);
  }
  return out;
};

describe("ledger (integration, fake razorpay)", () => {
  const fake = createFakeProvider();
  const { files } = buildAuthTestApp();
  const config = testConfig({ AUTH_RATE_LIMIT_MAX: "10000", RATE_LIMIT_MAX: "10000" });
  const app: Express = createApp({
    config,
    logger: silentLogger,
    healthChecks: {},
    storage: files.storage,
    sendEmail: () => Promise.resolve(),
    paymentProviders: [fake.provider],
  });
  const deps = buildPaymentDeps(config, silentLogger, [fake.provider]);

  let admin: Awaited<ReturnType<typeof createUserAndLogin>>;
  let superAdmin: Awaited<ReturnType<typeof createUserAndLogin>>;

  beforeAll(async () => {
    await connectTestDb();
    admin = await createUserAndLogin(app, "ADMIN");
    superAdmin = await createUserAndLogin(app, "SUPER_ADMIN");
  });
  afterAll(dropTestDb);

  // a fresh shop per test keeps each seller's numbers its own
  const paidOrder = async (quantity = 2) => {
    const shop = await createShop(app, `Shop ${randomUUID().slice(0, 6)}`);
    // 18% gst inside the price, so every share of the money shows up
    const lamp = await shop.lamp(5, "INR", 1_800);
    const paid = await buyAndPay(app, fake, [{ productId: lamp.id, sku: lamp.sku, quantity }]);
    const order = await Order.findById(paid.orderId).lean();
    if (!order) throw new Error("no order");
    return { ...paid, shop, order, sellerId: order.sellerId.toString() };
  };

  const journalsFor = (sourceId: string) =>
    request(app)
      .get(`/api/v1/ledger/journals?sourceId=${sourceId}`)
      .set(bearer(admin.accessToken))
      .expect(200);

  const balanceOf = async (sellerId: string) =>
    (await SellerBalance.findOne({ sellerId, currency: "INR" }).lean())?.balancePaise;

  const adjust = (token: string, body: Record<string, unknown>, key: string = randomUUID()) =>
    request(app)
      .post("/api/v1/ledger/journals")
      .set(bearer(token))
      .set("Idempotency-Key", key)
      .send(body);

  const reverse = (token: string, id: string) =>
    request(app)
      .post(`/api/v1/ledger/journals/${id}/reverse`)
      .set(bearer(token))
      .set("Idempotency-Key", randomUUID())
      .send({ reason: "Posted to the wrong seller" });

  // ---------- capture ----------

  it("books a captured payment from its outbox event, once", async () => {
    const { paymentId, providerPaymentId, order, sellerId, total } = await paidOrder();
    expect(order.totals.taxPaise).toBeGreaterThan(0);
    // nothing is booked until the publisher runs
    expect(await LedgerJournal.countDocuments({ sourceId: paymentId })).toBe(0);

    const run = await publishOutbox();
    expect(run.failed).toBe(0);
    expect(run.journals).toBeGreaterThanOrEqual(2);
    expect(await OutboxEvent.countDocuments({ status: "PENDING" })).toBe(0);

    const res = await journalsFor(paymentId);
    const [capture] = res.body.data as { kind: string; totalPaise: number; lines: Line[] }[];
    expect(capture).toMatchObject({ kind: "CAPTURE", totalPaise: total });
    expect(net(capture?.lines ?? [])).toEqual({
      PAYMENT_CLEARING: total,
      SELLER_PAYABLE: -(total - order.totals.taxPaise - order.totals.commissionPaise),
      COMMISSION_REVENUE: -order.totals.commissionPaise,
      TAX_LIABILITY: -order.totals.taxPaise,
    });
    expect(capture?.lines.every((l) => l.orderId === order._id.toString())).toBe(true);

    // the provider's fee is the platform's expense; the seller is not charged
    const fee = await journalsFor(providerPaymentId ?? "");
    expect(fee.body.data[0]).toMatchObject({
      kind: "GATEWAY_FEE",
      totalPaise: Math.round(total * 0.02),
    });
    expect(await balanceOf(sellerId)).toBe(order.totals.sellerNetPaise);
    expect(order.totals.sellerNetPaise).toBe(
      total - order.totals.taxPaise - order.totals.commissionPaise,
    );

    // delivering the same event again posts nothing
    await OutboxEvent.updateMany(
      { aggregateId: paymentId, type: "payment.captured" },
      { $set: { status: "PENDING" } },
    );
    expect((await publishOutbox()).journals).toBe(0);
    expect(await LedgerJournal.countDocuments({ sourceId: paymentId })).toBe(1);
    expect(await balanceOf(sellerId)).toBe(order.totals.sellerNetPaise);
  });

  it("posts each source once even with several publishers at the same moment", async () => {
    const { paymentId, sellerId, order } = await paidOrder(1);
    const runs = await Promise.all([publishOutbox(), publishOutbox(), publishOutbox()]);
    expect(runs.every((r) => r.failed === 0)).toBe(true);
    expect(await LedgerJournal.countDocuments({ sourceId: paymentId })).toBe(1);
    expect(await balanceOf(sellerId)).toBe(order.totals.sellerNetPaise);
    expect((await checkIntegrity()).ok).toBe(true);
  });

  // ---------- refunds ----------

  it("reverses each party's share when an order is refunded in parts", async () => {
    const { user, orderId, sellerId, total, shop } = await paidOrder();
    const part = Math.floor(total / 3);
    for (const amountPaise of [part, undefined]) {
      const asked = await request(app)
        .post("/api/v1/refunds")
        .set(bearer(user.accessToken))
        .set("Idempotency-Key", randomUUID())
        .send({ orderId, reason: "CHANGED_MIND", ...(amountPaise ? { amountPaise } : {}) })
        .expect(201);
      await request(app)
        .post(`/api/v1/refunds/${asked.body.data.id as string}/approve`)
        .set(bearer(shop.seller.accessToken))
        .send({})
        .expect(200);
    }
    await publishOutbox();

    const refunds = await request(app)
      .get(`/api/v1/ledger/journals?orderId=${orderId}&kind=ORDER_REFUND`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect((refunds.body.data as { totalPaise: number }[]).map((j) => j.totalPaise).sort()).toEqual(
      [part, total - part].sort(),
    );

    // fully refunded: the seller is owed nothing for it, the platform keeps no
    // commission or gst on it, and the money left the clearing account
    const all = await request(app)
      .get(`/api/v1/ledger/entries?orderId=${orderId}&limit=100`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(net(all.body.data as Line[])).toEqual({
      PAYMENT_CLEARING: 0,
      SELLER_PAYABLE: 0,
      COMMISSION_REVENUE: 0,
      TAX_LIABILITY: 0,
    });
    expect(await balanceOf(sellerId)).toBe(0);
  });

  it("holds late money as owed back and clears it when the recovery refund lands", async () => {
    const shop = await createShop(app, "Late Shop");
    const lamp = await shop.lamp();
    const user = await createUserAndLogin(app, "CUSTOMER");
    await request(app)
      .post("/api/v1/cart/items")
      .set(bearer(user.accessToken))
      .send({ productId: lamp.id, sku: lamp.sku, quantity: 1 })
      .expect(200);
    const checkout = await request(app)
      .post("/api/v1/checkout")
      .set(bearer(user.accessToken))
      .send({ shippingAddress: ADDRESS })
      .expect(201);
    const checkoutId = checkout.body.data.id as string;
    const started = await request(app)
      .post("/api/v1/payments")
      .set(bearer(user.accessToken))
      .set("Idempotency-Key", randomUUID())
      .send({ checkoutId })
      .expect(200);
    await request(app)
      .post(`/api/v1/checkout/${checkoutId}/cancel`)
      .set(bearer(user.accessToken))
      .expect(200);
    // the provider captured on its own after the checkout closed
    const paid = fake.pay(started.body.data.providerCheckout.orderId as string, {
      status: "CAPTURED",
    });
    await request(app)
      .post(`/api/v1/payments/mine/${started.body.data.payment.id as string}/verify`)
      .set(bearer(user.accessToken))
      .send(paid)
      .expect(409);
    const amount = started.body.data.payment.amountPaise as number;

    await publishOutbox();
    const late = await journalsFor(paid.providerPaymentId);
    expect(late.body.data).toHaveLength(1);
    expect(late.body.data[0]).toMatchObject({ kind: "LATE_PAYMENT", totalPaise: amount });

    await syncRefunds(deps, new Date(Date.now() + 10 * 60_000));
    await publishOutbox();
    const recovery = await LedgerJournal.findOne({ kind: "RECOVERY_REFUND" }).lean();
    expect(recovery?.totalPaise).toBe(amount);
    const trial = await request(app)
      .get("/api/v1/ledger/trial-balance?currency=INR")
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(trial.body.data.balanced).toBe(true);
    const owed = (trial.body.data.accounts as { code: string; balancePaise: number }[]).find(
      (a) => a.code === "REFUND_LIABILITY",
    );
    expect(owed?.balancePaise).toBe(0);
  });

  // ---------- immutability ----------

  it("never lets a posted journal or entry change or disappear", async () => {
    const journal = await LedgerJournal.findOne();
    if (!journal) throw new Error("no journal");
    await expect(
      LedgerJournal.updateOne({ _id: journal._id }, { $set: { totalPaise: 1 } }),
    ).rejects.toThrow(/append-only/);
    await expect(
      LedgerEntry.updateMany({ journalId: journal._id }, { $set: { amountPaise: 1 } }),
    ).rejects.toThrow(/append-only/);
    await expect(LedgerEntry.deleteMany({ journalId: journal._id })).rejects.toThrow(/append-only/);
    await expect(LedgerJournal.findOneAndDelete({ _id: journal._id })).rejects.toThrow(
      /append-only/,
    );
    journal.set("description", "edited");
    await expect(journal.save()).rejects.toThrow(/append-only/);
    await expect(journal.deleteOne()).rejects.toThrow(/append-only/);
    expect((await LedgerJournal.findById(journal._id))?.description).not.toBe("edited");
    expect((await checkIntegrity()).ok).toBe(true);
  });

  // ---------- manual journals ----------

  it("lets only a super admin post a balanced adjustment, with a reason and a key", async () => {
    const { sellerId } = await paidOrder(1);
    await publishOutbox();
    const before = (await balanceOf(sellerId)) ?? 0;
    const goodwill = {
      currency: "INR",
      reason: "Goodwill for a delayed payout",
      lines: [
        { account: "PLATFORM_ADJUSTMENTS", side: "DEBIT", amountPaise: 500 },
        { account: "SELLER_PAYABLE", side: "CREDIT", amountPaise: 500, sellerId },
      ],
    };

    await adjust(admin.accessToken, goodwill).expect(403);
    await request(app)
      .post("/api/v1/ledger/journals")
      .set(bearer(superAdmin.accessToken))
      .send(goodwill)
      .expect(400);
    const unbalanced = await adjust(superAdmin.accessToken, {
      ...goodwill,
      lines: [goodwill.lines[0], { ...goodwill.lines[1], amountPaise: 499 }],
    });
    expect(unbalanced.status).toBe(400);
    expect(unbalanced.body.error.message).toMatch(/does not balance/);
    const noSeller = await adjust(superAdmin.accessToken, {
      ...goodwill,
      lines: [goodwill.lines[0], { ...goodwill.lines[1], sellerId: undefined }],
    });
    expect(noSeller.status).toBe(400);
    expect(await LedgerJournal.countDocuments({ kind: "ADJUSTMENT" })).toBe(0);

    const key = randomUUID();
    const posted = await adjust(superAdmin.accessToken, goodwill, key);
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    expect(posted.body.data).toMatchObject({
      kind: "ADJUSTMENT",
      totalPaise: 500,
      reason: goodwill.reason,
      postedBy: superAdmin.userId,
      sourceType: "Manual",
    });
    // a retry with the same key is replayed, not posted again
    const replay = await adjust(superAdmin.accessToken, goodwill, key).expect(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.data.id).toBe(posted.body.data.id);
    expect(await LedgerJournal.countDocuments({ kind: "ADJUSTMENT" })).toBe(1);
    expect(await balanceOf(sellerId)).toBe(before + 500);
    expect(
      await AuditLog.countDocuments({
        action: "ledger.adjusted",
        targetId: posted.body.data.id as string,
      }),
    ).toBe(1);

    // ---------- reversal ----------
    const id = posted.body.data.id as string;
    await reverse(admin.accessToken, id).expect(403);
    const reversed = await reverse(superAdmin.accessToken, id);
    expect(reversed.status, JSON.stringify(reversed.body)).toBe(201);
    expect(reversed.body.data).toMatchObject({ kind: "REVERSAL", reversalOf: id, totalPaise: 500 });
    expect(await balanceOf(sellerId)).toBe(before);
    // once only, and a reversal is not reversed
    await reverse(superAdmin.accessToken, id).expect(409);
    await reverse(superAdmin.accessToken, reversed.body.data.id as string).expect(409);
    const original = await request(app)
      .get(`/api/v1/ledger/journals/${id}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(original.body.data.reversedBy).toBe(reversed.body.data.id);
    expect(await AuditLog.countDocuments({ action: "ledger.reversed", targetId: id })).toBe(1);
  });

  it("reverses one of two concurrent reversal requests and refuses the other", async () => {
    const { paymentId } = await paidOrder(1);
    await publishOutbox();
    const capture = await LedgerJournal.findOne({ sourceId: paymentId }).lean();
    const results = await Promise.all([
      reverse(superAdmin.accessToken, capture?._id.toString() ?? ""),
      reverse(superAdmin.accessToken, capture?._id.toString() ?? ""),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await LedgerJournal.countDocuments({ reversalOf: capture?._id })).toBe(1);
    expect((await checkIntegrity()).ok).toBe(true);
  });

  // ---------- reports and access ----------

  it("shows a seller only their own earnings", async () => {
    const a = await paidOrder(1);
    const b = await paidOrder(2);
    await publishOutbox();

    const earnings = await request(app)
      .get("/api/v1/earnings")
      .set(bearer(a.shop.seller.accessToken))
      .expect(200);
    expect(earnings.body.data).toEqual([
      expect.objectContaining({
        currency: "INR",
        grossSalesPaise: a.total,
        commissionPaise: a.order.totals.commissionPaise,
        taxHeldPaise: a.order.totals.taxPaise,
        refundedToCustomersPaise: 0,
        balancePaise: a.order.totals.sellerNetPaise,
      }),
    ]);

    const mine = await request(app)
      .get("/api/v1/earnings/entries")
      .set(bearer(a.shop.seller.accessToken))
      .expect(200);
    expect((mine.body.data as Line[]).every((e) => e.sellerId === a.sellerId)).toBe(true);
    // asking for another seller's order gives nothing
    const theirs = await request(app)
      .get(`/api/v1/earnings/entries?orderId=${b.orderId}`)
      .set(bearer(a.shop.seller.accessToken))
      .expect(200);
    expect(theirs.body.data).toEqual([]);

    // sellers and customers cannot read the books
    await request(app)
      .get("/api/v1/ledger/accounts")
      .set(bearer(a.shop.seller.accessToken))
      .expect(403);
    await request(app).get("/api/v1/earnings").set(bearer(a.user.accessToken)).expect(403);
    await request(app).get("/api/v1/ledger/trial-balance?currency=INR").expect(401);

    const report = await request(app)
      .get(`/api/v1/ledger/commissions?currency=INR&sellerId=${b.sellerId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(report.body.data.sellers).toEqual([
      {
        sellerId: b.sellerId,
        chargedPaise: b.order.totals.commissionPaise,
        reversedPaise: 0,
        netPaise: b.order.totals.commissionPaise,
      },
    ]);

    const accounts = await request(app)
      .get(`/api/v1/ledger/accounts?code=SELLER_PAYABLE&sellerId=${b.sellerId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(accounts.body.data[0]).toMatchObject({
      type: "LIABILITY",
      balancePaise: b.order.totals.sellerNetPaise,
    });
  });

  // ---------- integrity and recovery ----------

  it("finds a drifted seller balance and rebuilds it from the ledger", async () => {
    const { sellerId, order } = await paidOrder(1);
    await publishOutbox();
    await SellerBalance.updateOne({ sellerId, currency: "INR" }, { $inc: { balancePaise: 999 } });

    const check = await request(app)
      .get("/api/v1/ledger/integrity")
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(check.body.data.ok).toBe(false);
    expect(check.body.data.sellerBalanceMismatches).toEqual([
      expect.objectContaining({ sellerId, ledgerPaise: order.totals.sellerNetPaise }),
    ]);

    await request(app)
      .post("/api/v1/ledger/seller-balances/rebuild")
      .set(bearer(admin.accessToken))
      .expect(403);
    await request(app)
      .post("/api/v1/ledger/seller-balances/rebuild")
      .set(bearer(superAdmin.accessToken))
      .expect(200);
    expect(await balanceOf(sellerId)).toBe(order.totals.sellerNetPaise);
    expect((await checkIntegrity()).ok).toBe(true);
    expect(await AuditLog.countDocuments({ action: "ledger.balances_rebuilt" })).toBe(1);
  });

  it("keeps an event it cannot post waiting, with the reason, without blocking others", async () => {
    const [bad] = await OutboxEvent.create([
      {
        type: "payment.captured",
        aggregateType: "Payment",
        aggregateId: new mongoose.Types.ObjectId().toString(),
        payload: {
          orderIds: [new mongoose.Types.ObjectId().toString()],
          providerPaymentId: "pay_missing",
          amountPaise: 100,
          currency: "INR",
        },
      },
    ]);
    const { paymentId } = await paidOrder(1);
    const run = await publishOutbox();
    expect(run.failed).toBe(1);
    expect(await LedgerJournal.countDocuments({ sourceId: paymentId })).toBe(1);
    const waiting = await OutboxEvent.findById(bad?._id).lean();
    expect(waiting).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(waiting?.lastError).toMatch(/missing/);
    const integrity = await checkIntegrity();
    expect(integrity.ok).toBe(false);
    expect(integrity.outbox.failing).toBe(1);
    await OutboxEvent.deleteOne({ _id: bad?._id });
    expect((await checkIntegrity()).ok).toBe(true);
  });
});
