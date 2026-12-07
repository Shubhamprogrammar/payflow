import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import {
  PAYMENT_PROVIDERS,
  WEBHOOK_EVENT_STATUSES,
  type PaymentProviderName,
} from "../config/constants.js";
import { Payment } from "../models/payment.model.js";
import { PaymentAttempt } from "../models/payment-attempt.model.js";
import { WebhookEvent, type WebhookEventDocument } from "../models/webhook-event.model.js";
import {
  badRequest,
  conflict,
  createAppError,
  isDuplicateKeyError,
  notFound,
} from "../utils/errors.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import type { PaymentDeps } from "./payment-provider.service.js";
import { reconcilePayment } from "./payment.service.js";
import { syncRefundsForEvent } from "./refund.service.js";

// webhooks, the inbox way:
//
// 1. receive: check the signature on the raw bytes, save the event (unique
//    { provider, eventId }, so a resent event is stored once), queue it, answer
//    200. the answer comes only after the save, so an event we acknowledged is
//    never lost; if queueing fails the sweep queues it later.
// 2. process (worker, retried with backoff): an event only says "look at this
//    payment/refund". we ask the provider for the current state and apply it
//    with the same idempotent code as verify and reconcile, so a duplicate, a
//    late or an out-of-order event cannot move anything backwards.
// 3. an event that keeps failing becomes DEAD (our dead-letter list); an admin
//    can replay it, and every replay is audited.

// queues one event for processing (bullmq in the server, a fake in tests)
export type EnqueueWebhook = (event: { id: string; replays: number }) => Promise<void>;

export interface WebhookDeps extends PaymentDeps {
  enqueueWebhook: EnqueueWebhook;
}

export const webhookProviderParamsSchema = z.object({
  provider: z.enum(["razorpay", "stripe"]).transform((p) => p.toUpperCase() as PaymentProviderName),
});

export const webhookEventParamsSchema = z.object({ id: objectIdSchema });

export const webhookEventsQuerySchema = paginationQuerySchema.extend({
  provider: z.enum(PAYMENT_PROVIDERS).optional(),
  status: z.enum(WEBHOOK_EVENT_STATUSES).optional(),
  type: z.string().trim().min(1).max(100).optional(),
});

export const toWebhookEventResponse = (event: WebhookEventDocument) => ({
  id: event._id.toString(),
  provider: event.provider,
  eventId: event.eventId,
  type: event.type,
  object: event.object,
  providerOrderId: event.providerOrderId ?? null,
  providerPaymentId: event.providerPaymentId ?? null,
  providerRefundId: event.providerRefundId ?? null,
  status: event.status,
  duplicates: event.duplicates,
  attempts: event.attempts,
  replays: event.replays,
  lastError: event.lastError ?? null,
  result: event.result ?? null,
  occurredAt: event.occurredAt.toISOString(),
  receivedAt: event.createdAt.toISOString(),
  processedAt: event.processedAt ? event.processedAt.toISOString() : null,
});

// ---------- 1. receive ----------

export const receiveWebhook = async (
  providerName: PaymentProviderName,
  rawBody: Buffer,
  header: (name: string) => string | undefined,
  deps: WebhookDeps,
) => {
  const provider = deps.providers.get(providerName);
  if (!provider) throw notFound("Unknown webhook endpoint");
  const parsed = provider.parseWebhook({ rawBody, header, now: new Date() });
  if (!parsed.ok) {
    if (parsed.reason === "NOT_CONFIGURED") {
      throw createAppError("SERVICE_UNAVAILABLE", "Webhooks are not set up for this provider");
    }
    // never log the body or the signature itself
    deps.logger.warn({ provider: providerName, reason: parsed.reason }, "Webhook refused");
    throw badRequest(
      parsed.reason === "BAD_SIGNATURE" ? "Invalid webhook signature" : "Unreadable webhook",
    );
  }

  const { event } = parsed;
  const payloadHash = createHash("sha256").update(rawBody).digest("hex");
  let saved: WebhookEventDocument | null;
  let duplicate = false;
  try {
    saved = await WebhookEvent.create({
      provider: providerName,
      eventId: event.id,
      type: event.type,
      object: event.object,
      providerOrderId: event.providerOrderId,
      providerPaymentId: event.providerPaymentId,
      providerRefundId: event.providerRefundId,
      refundReceipt: event.refundReceipt,
      payloadHash,
      occurredAt: event.occurredAt,
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    duplicate = true;
    saved = await WebhookEvent.findOneAndUpdate(
      { provider: providerName, eventId: event.id },
      { $inc: { duplicates: 1 } },
      { returnDocument: "after" },
    );
    if (saved && saved.payloadHash !== payloadHash) {
      deps.logger.warn(
        { provider: providerName, eventId: event.id },
        "Webhook resent with the same id but a different body",
      );
    }
  }
  if (!saved) throw new Error("webhook event was not saved");

  // a duplicate of an event still waiting is queued again (in case the first
  // queueing was lost); done events are left alone
  if (saved.status === "RECEIVED") {
    await deps
      .enqueueWebhook({ id: saved._id.toString(), replays: saved.replays })
      .catch((error: unknown) => {
        deps.logger.error({ err: error, eventId: event.id }, "Could not queue webhook, sweep will");
      });
  }
  return { received: true, duplicate };
};

// ---------- 2. process ----------

const handlePaymentEvent = async (event: WebhookEventDocument, deps: PaymentDeps) => {
  let payment = event.providerOrderId
    ? await Payment.findOne({
        $or: mongoose.trusted([
          { providerOrderId: event.providerOrderId },
          { "providerOrders.orderId": event.providerOrderId },
        ]),
      })
    : null;
  if (!payment && event.providerPaymentId) {
    const attempt = await PaymentAttempt.findOne({ providerPaymentId: event.providerPaymentId });
    if (attempt) payment = await Payment.findById(attempt.paymentId);
  }
  if (!payment) return { status: "IGNORED" as const, result: "No matching payment" };
  const { payment: fresh } = await reconcilePayment(payment, deps);
  return { status: "PROCESSED" as const, result: `Payment ${fresh.status}` };
};

const handle = async (event: WebhookEventDocument, deps: PaymentDeps) => {
  if (event.object === "PAYMENT") return handlePaymentEvent(event, deps);
  if (event.object === "REFUND") {
    const results = await syncRefundsForEvent(
      {
        providerRefundId: event.providerRefundId ?? null,
        refundReceipt: event.refundReceipt ?? null,
        providerPaymentId: event.providerPaymentId ?? null,
      },
      deps,
    );
    return results.length > 0
      ? { status: "PROCESSED" as const, result: `Refunds ${results.join(", ")}` }
      : { status: "IGNORED" as const, result: "No matching refund" };
  }
  return { status: "IGNORED" as const, result: "Event type not used" };
};

// runs one event. safe to run twice; `final` = this is the last retry, so a
// failure makes the event DEAD
export const processWebhookEvent = async (
  eventId: string,
  deps: PaymentDeps,
  options: { final?: boolean } = {},
) => {
  const event = await WebhookEvent.findById(eventId);
  if (event?.status !== "RECEIVED") return event?.status ?? null;
  try {
    const { status, result } = await handle(event, deps);
    await WebhookEvent.updateOne(
      { _id: event._id, status: "RECEIVED" },
      {
        $set: { status, result, processedAt: new Date(), lastError: null },
        $inc: { attempts: 1 },
      },
    );
    return status;
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Unknown error";
    await WebhookEvent.updateOne(
      { _id: event._id, status: "RECEIVED" },
      {
        $set: { lastError: message, ...(options.final ? { status: "DEAD" } : {}) },
        $inc: { attempts: 1 },
      },
    );
    throw error;
  }
};

// events saved but never queued (redis was down) or whose job was lost
export const requeueWaitingWebhooks = async (
  enqueue: EnqueueWebhook,
  now = new Date(),
  olderThanMs = 120_000,
  batchSize = 100,
) => {
  const waiting = await WebhookEvent.find({
    status: "RECEIVED",
    updatedAt: mongoose.trusted({ $lte: new Date(now.getTime() - olderThanMs) }),
  })
    .sort({ updatedAt: 1 })
    .limit(batchSize);
  for (const event of waiting) {
    await enqueue({ id: event._id.toString(), replays: event.replays });
  }
  return waiting.length;
};

// ---------- 3. admin ----------

export const replayWebhookEvent = async (
  admin: AuthUser,
  eventId: string,
  meta: RequestMeta,
  deps: WebhookDeps,
) => {
  const event = await WebhookEvent.findOneAndUpdate(
    { _id: eventId, status: mongoose.trusted({ $ne: "RECEIVED" }) },
    { $set: { status: "RECEIVED", lastError: null, result: null }, $inc: { replays: 1 } },
    { returnDocument: "after" },
  );
  if (!event) {
    if (!(await WebhookEvent.exists({ _id: eventId }))) throw notFound("Webhook event not found");
    throw conflict("This event is already waiting to be processed");
  }
  await recordAudit({
    actorId: admin.id,
    action: "webhook_event.replayed",
    targetType: "WebhookEvent",
    targetId: eventId,
    metadata: { provider: event.provider, eventId: event.eventId, type: event.type },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  await deps.enqueueWebhook({ id: eventId, replays: event.replays });
  return toWebhookEventResponse(event);
};

export const listWebhookEvents = async (query: z.infer<typeof webhookEventsQuerySchema>) => {
  const filter = {
    ...(query.provider ? { provider: query.provider } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.type ? { type: query.type } : {}),
  };
  const [events, total] = await Promise.all([
    WebhookEvent.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    WebhookEvent.countDocuments(filter),
  ]);
  return { events: events.map(toWebhookEventResponse), total };
};

export const getWebhookEvent = async (eventId: string) => {
  const event = await WebhookEvent.findById(eventId);
  if (!event) throw notFound("Webhook event not found");
  return toWebhookEventResponse(event);
};
