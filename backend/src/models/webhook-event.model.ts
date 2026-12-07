import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { PAYMENT_PROVIDERS, WEBHOOK_EVENT_STATUSES } from "../config/constants.js";

// the inbox: every webhook is saved here BEFORE we answer the provider, then a
// worker processes it. the unique { provider, eventId } index drops duplicates.
// only ids are kept, not the provider's payload (it holds the customer's email,
// phone and card details); the worker asks the provider for the current state.
const webhookEventSchema = new Schema(
  {
    provider: { type: String, enum: PAYMENT_PROVIDERS, required: true, immutable: true },
    eventId: { type: String, required: true, immutable: true },
    type: { type: String, required: true, immutable: true },
    object: { type: String, enum: ["PAYMENT", "REFUND", "OTHER"], required: true, immutable: true },
    providerOrderId: { type: String, default: null, immutable: true },
    providerPaymentId: { type: String, default: null, immutable: true },
    providerRefundId: { type: String, default: null, immutable: true },
    refundReceipt: { type: String, default: null, immutable: true },
    // sha-256 of the body, to tell a resent event from a different one with the same id
    payloadHash: { type: String, required: true, immutable: true },
    occurredAt: { type: Date, required: true, immutable: true },
    status: { type: String, enum: WEBHOOK_EVENT_STATUSES, required: true, default: "RECEIVED" },
    // times the provider sent it again after we saved it
    duplicates: { type: Number, required: true, default: 0 },
    attempts: { type: Number, required: true, default: 0 },
    // bumped by an admin replay; part of the job id, so a replay is a new job
    replays: { type: Number, required: true, default: 0 },
    lastError: { type: String, default: null },
    // what processing found, e.g. "payment captured" or "no matching payment"
    result: { type: String, default: null },
    processedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "webhookEvents" },
);

webhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
// the sweep looks for events left waiting
webhookEventSchema.index({ status: 1, updatedAt: 1 });
webhookEventSchema.index({ createdAt: -1 });

export type WebhookEventDocument = HydratedDocument<InferSchemaType<typeof webhookEventSchema>>;

export const WebhookEvent = mongoose.model("WebhookEvent", webhookEventSchema);
