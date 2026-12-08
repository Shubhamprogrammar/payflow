import mongoose, { type PipelineStage } from "mongoose";
import { z } from "zod";
import {
  ANALYTICS_INTERVALS,
  ANALYTICS_LIMITS,
  SUPPORTED_CURRENCIES,
  type AnalyticsInterval,
} from "../config/constants.js";
import type { AppConfig } from "../config/env.js";
import { Booking } from "../models/booking.model.js";
import { Order } from "../models/order.model.js";
import { PaymentAttempt } from "../models/payment-attempt.model.js";
import { Refund } from "../models/refund.model.js";
import { Seller } from "../models/seller.model.js";
import { Transfer } from "../models/transfer.model.js";
import { User } from "../models/user.model.js";
import { averagePaise, bucketKeys, fillSeries, rateBps } from "../utils/analytics.js";
import { notFound } from "../utils/errors.js";
import type { AuthUser } from "./auth.service.js";

// sales, refunds, commissions, bookings and payment success over a window, as
// totals and as a series (by day, week or month in the platform's time zone).
// read-only aggregations over the immutable order snapshots, refunds and
// payment attempts; money stays in integer paise, one currency per report.
// (the ledger stays the source of truth for balances; these are reports.)

const DAY_MS = 86_400_000;

export const analyticsQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    interval: z.enum(ANALYTICS_INTERVALS).default("day"),
    currency: z.enum(SUPPORTED_CURRENCIES).default("INR"),
  })
  .transform((q) => {
    const to = q.to ?? new Date();
    const from = q.from ?? new Date(to.getTime() - ANALYTICS_LIMITS.DEFAULT_WINDOW_DAYS * DAY_MS);
    return { ...q, from, to };
  })
  .refine((q) => q.to > q.from, { error: "to must be after from", path: ["to"] })
  .refine((q) => q.to.getTime() - q.from.getTime() <= ANALYTICS_LIMITS.MAX_WINDOW_DAYS * DAY_MS, {
    error: `At most ${ANALYTICS_LIMITS.MAX_WINDOW_DAYS} days per report`,
    path: ["from"],
  });

type Query = z.infer<typeof analyticsQuerySchema>;

// the same bucket keys as utils/analytics bucketKeys
const bucket = (field: string, interval: AnalyticsInterval, timezone: string) => ({
  $dateToString: {
    format: "%Y-%m-%d",
    timezone,
    date: { $dateTrunc: { date: field, unit: interval, timezone, startOfWeek: "monday" } },
  },
});

const window = (q: Query) => ({ $gte: q.from, $lt: q.to });

interface SalesRow {
  _id: string;
  orders: number;
  grossPaise: number;
  commissionPaise: number;
  taxPaise: number;
  sellerNetPaise: number;
}

interface RefundRow {
  _id: string;
  refunds: number;
  refundedPaise: number;
  commissionReversalPaise: number;
  taxReversalPaise: number;
  sellerAdjustmentPaise: number;
}

// orders paid and refunds made in the window, per bucket. `match` narrows to
// one seller (or nothing for the platform).
const salesAndRefunds = async (q: Query, timezone: string, match: Record<string, unknown>) => {
  const [sales, refunds] = await Promise.all([
    Order.aggregate<SalesRow>([
      { $match: { ...match, currency: q.currency, paidAt: window(q) } },
      {
        $group: {
          _id: bucket("$paidAt", q.interval, timezone),
          orders: { $sum: 1 },
          grossPaise: { $sum: "$totals.totalPaise" },
          commissionPaise: { $sum: "$totals.commissionPaise" },
          taxPaise: { $sum: "$totals.taxPaise" },
          sellerNetPaise: { $sum: "$totals.sellerNetPaise" },
        },
      },
    ]),
    Refund.aggregate<RefundRow>([
      {
        $match: {
          ...match,
          kind: "ORDER",
          status: "SUCCEEDED",
          currency: q.currency,
          succeededAt: window(q),
        },
      },
      {
        $group: {
          _id: bucket("$succeededAt", q.interval, timezone),
          refunds: { $sum: 1 },
          refundedPaise: { $sum: "$amountPaise" },
          commissionReversalPaise: { $sum: { $ifNull: ["$commissionReversalPaise", 0] } },
          taxReversalPaise: { $sum: { $ifNull: ["$taxReversalPaise", 0] } },
          sellerAdjustmentPaise: { $sum: { $ifNull: ["$sellerAdjustmentPaise", 0] } },
        },
      },
    ]),
  ]);
  const total = <T extends object>(rows: T[], key: keyof T) =>
    rows.reduce((sum, r) => sum + Number(r[key]), 0);

  const orders = total(sales, "orders");
  const gross = total(sales, "grossPaise");
  const refunded = total(refunds, "refundedPaise");
  const summary = {
    orders,
    grossSalesPaise: gross,
    refunds: total(refunds, "refunds"),
    refundedPaise: refunded,
    netSalesPaise: gross - refunded,
    // what the platform keeps after commission given back on refunds
    commissionPaise: total(sales, "commissionPaise") - total(refunds, "commissionReversalPaise"),
    taxPaise: total(sales, "taxPaise") - total(refunds, "taxReversalPaise"),
    sellerEarningsPaise: total(sales, "sellerNetPaise") - total(refunds, "sellerAdjustmentPaise"),
    averageOrderPaise: averagePaise(gross, orders),
    refundRateBps: rateBps(refunded, gross),
  };

  const byPeriod = new Map<
    string,
    { orders: number; grossSalesPaise: number; refundedPaise: number; commissionPaise: number }
  >();
  const row = (key: string) => {
    let r = byPeriod.get(key);
    if (!r) {
      r = { orders: 0, grossSalesPaise: 0, refundedPaise: 0, commissionPaise: 0 };
      byPeriod.set(key, r);
    }
    return r;
  };
  for (const s of sales) {
    const r = row(s._id);
    r.orders += s.orders;
    r.grossSalesPaise += s.grossPaise;
    r.commissionPaise += s.commissionPaise;
  }
  for (const f of refunds) {
    const r = row(f._id);
    r.refundedPaise += f.refundedPaise;
    r.commissionPaise -= f.commissionReversalPaise;
  }
  const series = fillSeries(bucketKeys(q.from, q.to, q.interval, timezone), byPeriod, {
    orders: 0,
    grossSalesPaise: 0,
    refundedPaise: 0,
    commissionPaise: 0,
  }).map((p) => ({ ...p, netSalesPaise: p.grossSalesPaise - p.refundedPaise }));

  return { summary, series };
};

// what sold best: by revenue (what buyers paid for the line), then quantity
const topProducts = (q: Query, match: Record<string, unknown>) =>
  Order.aggregate<{
    _id: mongoose.Types.ObjectId;
    title: string;
    type: string;
    quantity: number;
    revenuePaise: number;
  }>([
    { $match: { ...match, currency: q.currency, paidAt: window(q) } },
    { $unwind: "$items" },
    {
      $group: {
        _id: "$items.productId",
        title: { $last: "$items.title" },
        type: { $last: "$items.type" },
        quantity: { $sum: "$items.quantity" },
        revenuePaise: { $sum: "$items.netPaise" },
      },
    },
    { $sort: { revenuePaise: -1, quantity: -1, _id: 1 } },
    { $limit: ANALYTICS_LIMITS.TOP_N },
  ] as PipelineStage[]).then((rows) =>
    rows.map((r) => ({
      productId: r._id.toString(),
      title: r.title,
      type: r.type,
      quantity: r.quantity,
      revenuePaise: r.revenuePaise,
    })),
  );

// service bookings whose slot is in the window, by status
const bookingStats = async (q: Query, match: Record<string, unknown>) => {
  const rows = await Booking.aggregate<{ _id: string; count: number }>([
    {
      $match: {
        ...match,
        slotStart: window(q),
        status: { $in: ["CONFIRMED", "CANCELLED", "COMPLETED", "NO_SHOW"] },
      },
    },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  const count = (status: string) => rows.find((r) => r._id === status)?.count ?? 0;
  const completed = count("COMPLETED");
  const noShow = count("NO_SHOW");
  const cancelled = count("CANCELLED");
  return {
    upcoming: count("CONFIRMED"),
    completed,
    cancelled,
    noShow,
    cancellationRateBps: rateBps(cancelled, completed + noShow + cancelled + count("CONFIRMED")),
    noShowRateBps: rateBps(noShow, completed + noShow),
  };
};

const reportWindow = (q: Query, timezone: string) => ({
  from: q.from.toISOString(),
  to: q.to.toISOString(),
  interval: q.interval,
  currency: q.currency,
  timezone,
});

// ---------- seller ----------

// GET /analytics/seller: the signed-in seller's own numbers only
export const getSellerAnalytics = async (user: AuthUser, q: Query, config: AppConfig) => {
  const seller = await Seller.findOne({ userId: user.id }).lean();
  if (!seller) throw notFound("Seller profile not found");
  const timezone = config.settlements.timezone;
  const match = { sellerId: seller._id };
  const [sales, products, bookings] = await Promise.all([
    salesAndRefunds(q, timezone, match),
    topProducts(q, match),
    bookingStats(q, match),
  ]);
  return {
    window: reportWindow(q, timezone),
    summary: sales.summary,
    series: sales.series,
    topProducts: products,
    bookings,
  };
};

// ---------- platform ----------

// payment tries by provider: how many were captured, how many failed
const paymentStats = async (q: Query) => {
  const rows = await PaymentAttempt.aggregate<{
    _id: { provider: string; status: string; method: string | null };
    count: number;
    amountPaise: number;
  }>([
    { $match: { currency: q.currency, createdAt: window(q) } },
    {
      $group: {
        _id: { provider: "$provider", status: "$status", method: "$method" },
        count: { $sum: 1 },
        amountPaise: { $sum: "$amountPaise" },
      },
    },
  ]);
  const captured = (s: string) => s === "CAPTURED" || s === "REFUNDED";
  const providers = new Map<
    string,
    { attempts: number; captured: number; failed: number; capturedPaise: number }
  >();
  const methods = new Map<string, number>();
  for (const r of rows) {
    const p = providers.get(r._id.provider) ?? {
      attempts: 0,
      captured: 0,
      failed: 0,
      capturedPaise: 0,
    };
    p.attempts += r.count;
    if (captured(r._id.status)) {
      p.captured += r.count;
      p.capturedPaise += r.amountPaise;
      const method = r._id.method ?? "unknown";
      methods.set(method, (methods.get(method) ?? 0) + r.count);
    }
    if (r._id.status === "FAILED") p.failed += r.count;
    providers.set(r._id.provider, p);
  }
  const all = [...providers.values()];
  const capturedCount = all.reduce((s, p) => s + p.captured, 0);
  const failedCount = all.reduce((s, p) => s + p.failed, 0);
  return {
    attempts: all.reduce((s, p) => s + p.attempts, 0),
    captured: capturedCount,
    failed: failedCount,
    // of the tries that finished: tries still open are not counted either way
    successRateBps: rateBps(capturedCount, capturedCount + failedCount),
    byProvider: [...providers]
      .map(([provider, p]) => ({
        provider,
        ...p,
        successRateBps: rateBps(p.captured, p.captured + p.failed),
      }))
      .sort((a, b) => b.attempts - a.attempts),
    byMethod: [...methods]
      .map(([method, count]) => ({ method, captured: count }))
      .sort((a, b) => b.captured - a.captured),
  };
};

const topSellers = (q: Query) =>
  Order.aggregate<{
    _id: mongoose.Types.ObjectId;
    storeName: string;
    orders: number;
    grossPaise: number;
  }>([
    { $match: { currency: q.currency, paidAt: window(q) } },
    {
      $group: {
        _id: "$sellerId",
        storeName: { $last: "$storeName" },
        orders: { $sum: 1 },
        grossPaise: { $sum: "$totals.totalPaise" },
      },
    },
    { $sort: { grossPaise: -1, _id: 1 } },
    { $limit: ANALYTICS_LIMITS.TOP_N },
  ]).then((rows) =>
    rows.map((r) => ({
      sellerId: r._id.toString(),
      storeName: r.storeName,
      orders: r.orders,
      grossSalesPaise: r.grossPaise,
    })),
  );

// GET /analytics/platform (admins)
export const getPlatformAnalytics = async (q: Query, config: AppConfig) => {
  const timezone = config.settlements.timezone;
  const inWindow = mongoose.trusted(window(q));
  const [sales, payments, sellers, products, bookings, newCustomers, newSellers, payouts] =
    await Promise.all([
      salesAndRefunds(q, timezone, {}),
      paymentStats(q),
      topSellers(q),
      topProducts(q, {}),
      bookingStats(q, {}),
      User.countDocuments({ role: "CUSTOMER", createdAt: inWindow }),
      Seller.countDocuments({ status: "APPROVED", reviewedAt: inWindow }),
      Transfer.aggregate<{ count: number; amountPaise: number }>([
        { $match: { currency: q.currency, processedAt: window(q) } },
        { $group: { _id: null, count: { $sum: 1 }, amountPaise: { $sum: "$amountPaise" } } },
      ]),
    ]);
  return {
    window: reportWindow(q, timezone),
    summary: sales.summary,
    series: sales.series,
    payments,
    topSellers: sellers,
    topProducts: products,
    bookings,
    growth: { newCustomers, newSellers },
    payouts: { processed: payouts[0]?.count ?? 0, processedPaise: payouts[0]?.amountPaise ?? 0 },
  };
};
