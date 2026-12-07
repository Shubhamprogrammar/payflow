import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { PAYMENT_METHODS, PAYMENT_PROVIDERS, SUPPORTED_CURRENCIES } from "../config/constants.js";

const healthSchema = new Schema(
  {
    consecutiveFailures: { type: Number, required: true, default: 0, min: 0 },
    lastFailureAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastError: { type: String, default: null },
    openedUntil: { type: Date, default: null },
  },
  { _id: false },
);

// how the platform routes payments to one provider (set by admins), and that
// provider's health. one document per provider, created with safe defaults the
// first time it is needed.
const paymentProviderConfigSchema = new Schema(
  {
    provider: { type: String, enum: PAYMENT_PROVIDERS, required: true, immutable: true },
    enabled: { type: Boolean, required: true, default: true },
    // lower goes first
    priority: { type: Number, required: true, min: 0, max: 1000 },
    currencies: [{ type: String, enum: SUPPORTED_CURRENCIES }],
    // ISO country codes; empty = every country
    countries: [{ type: String, match: /^[A-Z]{2}$/ }],
    methods: [{ type: String, enum: PAYMENT_METHODS }],
    // circuit breaker: after too many "no answer" calls in a row the provider
    // gets no new payments until openedUntil
    health: { type: healthSchema, required: true, default: () => ({}) },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, strict: true, collection: "paymentProviderConfigs" },
);

paymentProviderConfigSchema.index({ provider: 1 }, { unique: true });

export type PaymentProviderConfigDocument = HydratedDocument<
  InferSchemaType<typeof paymentProviderConfigSchema>
>;

export const PaymentProviderConfig = mongoose.model(
  "PaymentProviderConfig",
  paymentProviderConfigSchema,
);
