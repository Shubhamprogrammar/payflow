import mongoose from "mongoose";
import { z } from "zod";
import { NOTIFICATION_LIMITS, type NotificationType } from "../config/constants.js";
import type { Logger } from "../config/logger.js";
import { Notification, type NotificationDocument } from "../models/notification.model.js";
import { Order } from "../models/order.model.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { Payment } from "../models/payment.model.js";
import { Product } from "../models/product.model.js";
import { Refund } from "../models/refund.model.js";
import { Seller } from "../models/seller.model.js";
import { User } from "../models/user.model.js";
import { conflict, isDuplicateKeyError, notFound } from "../utils/errors.js";
import { formatSlot, messageFor, type MessageFacts } from "../utils/notifications.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import type { AuthUser } from "./auth.service.js";
import type { SendEmail } from "./email.service.js";

// notifications are made from outbox events, the same events the ledger reads:
// whatever changed money or a booking already wrote one in its own transaction,
// so nothing is missed and nothing here can slow down or break a payment.
// 1. dispatch: each new event -> one notification per person who should know
//    (in-app, plus an email unless they turned emails off). the event is then
//    marked notifiedAt; a unique index makes a second run a no-op.
// 2. deliver: pending emails are sent with retries and growing waits.

// ---------- 1. events -> notifications ----------

interface Draft {
  userId: string;
  type: NotificationType;
  facts: MessageFacts;
  link: string | null;
}

// the events that tell someone something
export const NOTIFIABLE_EVENTS = [
  "payment.captured",
  "refund.requested",
  "refund.approved",
  "refund.succeeded",
  "booking.cancelled",
  "booking.rescheduled",
  "payout.processed",
  "payout.failed",
  "seller.approved",
  "seller.rejected",
];

interface EventRow {
  _id: mongoose.Types.ObjectId;
  type: string;
  aggregateId: string;
  payload?: unknown;
}

const sellerUserId = async (sellerId: unknown) =>
  (await Seller.findById(sellerId).lean())?.userId.toString() ?? null;

const str = (value: unknown) => (typeof value === "string" ? value : null);
const num = (value: unknown) => (typeof value === "number" ? value : 0);

const byWhom = (by: string | null, forSeller: boolean) => {
  if (by === "CUSTOMER") return "the customer";
  if (by === "SELLER") return forSeller ? "your store" : "the store";
  return "PayFlow support";
};

// who should hear about one event, and what. lookups only, no writes.
const draftsFor = async (event: EventRow): Promise<Draft[]> => {
  const p = (event.payload ?? {}) as Record<string, unknown>;

  if (event.type === "payment.captured") {
    const payment = await Payment.findById(event.aggregateId).lean();
    const orders = await Order.find({ checkoutId: payment?.checkoutId }).lean();
    if (!payment || orders.length === 0) return [];
    const drafts: Draft[] = [
      {
        userId: payment.userId.toString(),
        type: "ORDER_PAID",
        facts: {
          amountPaise: payment.amountPaise,
          currency: payment.currency,
          orderNumbers: orders.map((o) => o.orderNumber),
        },
        link: "/account/orders",
      },
    ];
    for (const order of orders) {
      const seller = await sellerUserId(order.sellerId);
      if (!seller) continue;
      drafts.push({
        userId: seller,
        type: "NEW_ORDER",
        facts: {
          amountPaise: order.totals.totalPaise,
          currency: order.currency,
          orderNumbers: [order.orderNumber],
        },
        link: `/seller/orders/${order._id.toString()}`,
      });
    }
    return drafts;
  }

  if (event.type.startsWith("refund.")) {
    const refund = await Refund.findById(event.aggregateId).lean();
    if (!refund) return [];
    const order = refund.orderId ? await Order.findById(refund.orderId).lean() : null;
    const facts = {
      amountPaise: refund.amountPaise,
      currency: refund.currency,
      orderNumbers: order ? [order.orderNumber] : [],
    };
    if (event.type === "refund.requested") {
      const seller = await sellerUserId(refund.sellerId);
      return seller
        ? [{ userId: seller, type: "REFUND_REQUESTED", facts, link: "/seller/refunds" }]
        : [];
    }
    // a cancelled booking's refund is told by the booking notification
    if (event.type === "refund.approved" && refund.reason === "BOOKING_CANCELLED") return [];
    const type = event.type === "refund.approved" ? "REFUND_APPROVED" : "REFUND_SUCCEEDED";
    return [{ userId: refund.customerId.toString(), type, facts, link: "/account/refunds" }];
  }

  if (event.type === "booking.cancelled" || event.type === "booking.rescheduled") {
    const product = await Product.findById(p.productId).lean();
    const timezone = product?.service?.timezone ?? "Asia/Kolkata";
    const by = str(p.by);
    const slot = (iso: unknown) => (str(iso) ? formatSlot(new Date(str(iso) ?? ""), timezone) : "");
    const cancelled = event.type === "booking.cancelled";
    const base = {
      productTitle: product?.title ?? "A booking",
      slot: slot(cancelled ? p.slotStart : p.fromStart),
      newSlot: slot(p.toStart),
      reason: str(p.reason),
      amountPaise: num(p.refundPaise),
      currency: str(p.currency) ?? "INR",
    };
    const type = cancelled ? "BOOKING_CANCELLED" : "BOOKING_RESCHEDULED";
    const drafts: Draft[] = [];
    // the other side hears about it; after an admin's change, both do
    if (by !== "CUSTOMER") {
      drafts.push({
        userId: str(p.customerId) ?? "",
        type,
        facts: { ...base, byWhom: byWhom(by, false) },
        link: `/account/bookings/${event.aggregateId}`,
      });
    }
    if (by !== "SELLER") {
      const seller = await sellerUserId(p.sellerId);
      if (seller) {
        drafts.push({
          userId: seller,
          type,
          // the seller is not told about the customer's refund amount twice
          facts: { ...base, byWhom: byWhom(by, true), amountPaise: 0 },
          link: `/seller/bookings/${event.aggregateId}`,
        });
      }
    }
    return drafts.filter((d) => d.userId);
  }

  if (event.type === "payout.processed" || event.type === "payout.failed") {
    const seller = await sellerUserId(p.sellerId);
    if (!seller) return [];
    return [
      {
        userId: seller,
        type: event.type === "payout.processed" ? "PAYOUT_PROCESSED" : "PAYOUT_FAILED",
        facts: {
          amountPaise: num(p.amountPaise),
          currency: str(p.currency) ?? "INR",
          reason: str(p.reason),
        },
        link: "/seller/settlements",
      },
    ];
  }

  if (event.type === "seller.approved" || event.type === "seller.rejected") {
    const userId = str(p.userId);
    if (!userId) return [];
    return [
      {
        userId,
        type: event.type === "seller.approved" ? "SELLER_APPROVED" : "SELLER_REJECTED",
        facts: { reason: str(p.reason) },
        link: event.type === "seller.approved" ? "/seller" : "/account",
      },
    ];
  }
  return [];
};

// saves the drafts; an email is queued only for active users who want them
const save = async (event: EventRow, drafts: Draft[], now: Date) => {
  const users = await User.find(
    { _id: mongoose.trusted({ $in: drafts.map((d) => d.userId) }) },
    { status: 1, notifyByEmail: 1 },
  );
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  let made = 0;
  for (const draft of drafts) {
    const user = byId.get(draft.userId);
    if (!user) continue;
    // not lean: users from before this setting get its default (true)
    const wantsEmail = user.status === "ACTIVE" && user.notifyByEmail;
    try {
      await Notification.create({
        userId: draft.userId,
        type: draft.type,
        ...messageFor(draft.type, draft.facts),
        link: draft.link,
        sourceEventId: event._id,
        email: wantsEmail
          ? { status: "PENDING", attempts: 0, nextAttemptAt: now }
          : { status: "SKIPPED", attempts: 0 },
      });
      made += 1;
    } catch (error) {
      // made by an earlier run that stopped before marking the event
      if (!isDuplicateKeyError(error)) throw error;
    }
  }
  return made;
};

export const dispatchNotifications = async (logger: Logger, now = new Date(), batch = 100) => {
  const events = await OutboxEvent.find({
    notifiedAt: null,
    type: mongoose.trusted({ $in: NOTIFIABLE_EVENTS }),
    createdAt: mongoose.trusted({
      $gte: new Date(now.getTime() - NOTIFICATION_LIMITS.EVENT_MAX_AGE_MS),
    }),
  })
    .sort({ createdAt: 1 })
    // not lean: events from before notifications get notifyAttempts' default (0)
    .limit(batch);
  let made = 0;
  for (const event of events) {
    try {
      made += await save(event, await draftsFor(event), now);
      await OutboxEvent.updateOne(
        { _id: event._id },
        { $set: { notifiedAt: now, notifyError: null } },
      );
    } catch (error) {
      // tried again next run; after a few tries it is given up (a notification
      // is not worth blocking the others for)
      const attempts = event.notifyAttempts + 1;
      const message = error instanceof Error ? error.message : "failed";
      logger.warn({ err: error, eventId: event._id.toString(), attempts }, "Notification not made");
      await OutboxEvent.updateOne(
        { _id: event._id },
        {
          $set: {
            notifyAttempts: attempts,
            notifyError: message,
            ...(attempts >= NOTIFICATION_LIMITS.EMAIL_MAX_ATTEMPTS ? { notifiedAt: now } : {}),
          },
        },
      );
    }
  }
  return { events: events.length, notifications: made };
};

// ---------- 2. emails ----------

const emailText = (n: NotificationDocument, frontendUrl: string) =>
  [
    n.body,
    "",
    n.link ? `Open PayFlow: ${frontendUrl}${n.link}` : `Open PayFlow: ${frontendUrl}`,
    "",
    "You get these emails about your orders, refunds, bookings and payouts.",
    `Turn them off in your notification settings: ${frontendUrl}/account/notifications`,
  ].join("\n");

export const deliverEmails = async (
  sendEmail: SendEmail,
  frontendUrl: string,
  logger: Logger,
  now = new Date(),
  batch = 50,
) => {
  const due = await Notification.find(
    {
      "email.status": "PENDING",
      "email.nextAttemptAt": mongoose.trusted({ $lte: now }),
    },
    { _id: 1 },
  )
    .sort({ "email.nextAttemptAt": 1 })
    .limit(batch)
    .lean();
  let sent = 0;
  let failed = 0;
  for (const { _id } of due) {
    // claim it: another sender running at the same time skips it
    const n = await Notification.findOneAndUpdate(
      {
        _id,
        "email.status": "PENDING",
        "email.nextAttemptAt": mongoose.trusted({ $lte: now }),
      },
      {
        $set: {
          "email.nextAttemptAt": new Date(now.getTime() + NOTIFICATION_LIMITS.EMAIL_LOCK_MS),
        },
        $inc: { "email.attempts": 1 },
      },
      { returnDocument: "after" },
    );
    if (!n) continue;
    const user = await User.findById(n.userId, { email: 1, status: 1, notifyByEmail: 1 });
    if (!user || user.status !== "ACTIVE" || !user.notifyByEmail) {
      await Notification.updateOne({ _id }, { $set: { "email.status": "SKIPPED" } });
      continue;
    }
    try {
      await sendEmail({ to: user.email, subject: n.title, text: emailText(n, frontendUrl) });
      await Notification.updateOne(
        { _id },
        { $set: { "email.status": "SENT", "email.sentAt": new Date(), "email.lastError": null } },
      );
      sent += 1;
    } catch (error) {
      const lastError = error instanceof Error ? error.message : "send failed";
      const giveUp = n.email.attempts >= NOTIFICATION_LIMITS.EMAIL_MAX_ATTEMPTS;
      // 1, 2, 4, 8 minutes...
      const wait = NOTIFICATION_LIMITS.EMAIL_RETRY_BASE_MS * 2 ** (n.email.attempts - 1);
      await Notification.updateOne(
        { _id },
        {
          $set: {
            "email.status": giveUp ? "FAILED" : "PENDING",
            "email.lastError": lastError,
            "email.nextAttemptAt": giveUp ? null : new Date(now.getTime() + wait),
          },
        },
      );
      failed += 1;
      logger.warn(
        { err: error, notificationId: _id.toString(), giveUp },
        "Notification email not sent",
      );
    }
  }
  return { sent, failed };
};

// ---------- the user's own notifications ----------

export const notificationParamsSchema = z.object({ id: objectIdSchema });
export const myNotificationsQuerySchema = paginationQuerySchema.extend({
  unread: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});
export const preferencesSchema = z.object({ notifyByEmail: z.boolean() });

const toNotification = (n: NotificationDocument) => ({
  id: n._id.toString(),
  type: n.type,
  title: n.title,
  body: n.body,
  link: n.link ?? null,
  readAt: n.readAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});

export const listMyNotifications = async (
  user: AuthUser,
  query: z.infer<typeof myNotificationsQuerySchema>,
) => {
  const filter = { ...(query.unread ? { readAt: null } : {}), userId: user.id };
  const [rows, total, unread] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId: user.id, readAt: null }),
  ]);
  return { notifications: rows.map(toNotification), total, unread };
};

export const unreadCount = async (user: AuthUser) => ({
  unread: await Notification.countDocuments({ userId: user.id, readAt: null }),
});

export const markRead = async (user: AuthUser, id: string) => {
  const n = await Notification.findOneAndUpdate(
    { _id: id, userId: user.id },
    [{ $set: { readAt: { $ifNull: ["$readAt", "$$NOW"] } } }],
    { returnDocument: "after", updatePipeline: true },
  );
  if (!n) throw notFound("Notification not found");
  return toNotification(n);
};

export const markAllRead = async (user: AuthUser) => {
  const result = await Notification.updateMany(
    { userId: user.id, readAt: null },
    { $set: { readAt: new Date() } },
  );
  return { marked: result.modifiedCount };
};

export const getPreferences = async (user: AuthUser) => {
  const row = await User.findById(user.id, { notifyByEmail: 1 });
  if (!row) throw notFound("User not found");
  return { notifyByEmail: row.notifyByEmail };
};

export const updatePreferences = async (
  user: AuthUser,
  input: z.infer<typeof preferencesSchema>,
) => {
  const row = await User.findOneAndUpdate(
    { _id: user.id },
    { $set: { notifyByEmail: input.notifyByEmail } },
    { returnDocument: "after" },
  );
  if (!row) throw conflict("Your account changed, please sign in again");
  return { notifyByEmail: row.notifyByEmail };
};
