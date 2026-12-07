import mongoose from "mongoose";
import { z } from "zod";
import {
  PAYMENT_METHODS,
  PAYMENT_PROVIDERS,
  SUPPORTED_CURRENCIES,
  type PaymentMethod,
  type PaymentProviderName,
} from "../config/constants.js";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import {
  PaymentProviderConfig,
  type PaymentProviderConfigDocument,
} from "../models/payment-provider-config.model.js";
import { badRequest, isDuplicateKeyError, notFound } from "../utils/errors.js";
import {
  routePayment,
  type RoutingCandidate,
  type RoutingRequest,
} from "../utils/payment-routing.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import { recordAudit } from "./audit.service.js";
import {
  isProviderError,
  type PaymentProvider,
  type ProviderCapabilities,
} from "./providers/payment-provider.js";
import { createRazorpayProvider, RAZORPAY_CAPABILITIES } from "./providers/razorpay.provider.js";
import { createStripeProvider, STRIPE_CAPABILITIES } from "./providers/stripe.provider.js";

// everything about the providers themselves: which ones exist, how payments are
// routed between them, and whether they are healthy.

export interface PaymentDeps {
  config: AppConfig;
  logger: Logger;
  // only the providers whose keys are set, each wrapped with health tracking
  providers: ReadonlyMap<PaymentProviderName, PaymentProvider>;
}

export const PROVIDER_CAPABILITIES: Record<PaymentProviderName, ProviderCapabilities> = {
  RAZORPAY: RAZORPAY_CAPABILITIES,
  STRIPE: STRIPE_CAPABILITIES,
};

// razorpay first for rupees (upi, netbanking...), stripe for cards and dollars
const DEFAULT_PRIORITY: Record<PaymentProviderName, number> = { RAZORPAY: 10, STRIPE: 20 };

// the providers whose keys are set
export const createPaymentProviders = (config: AppConfig): PaymentProvider[] => {
  const providers: PaymentProvider[] = [];
  const timeoutMs = config.payments.providerTimeoutMs;
  const secrets = config.payments.webhookSecrets;
  if (config.payments.razorpay) {
    providers.push(
      createRazorpayProvider({
        ...config.payments.razorpay,
        timeoutMs,
        webhookSecret: secrets.razorpay,
      }),
    );
  }
  if (config.payments.stripe) {
    providers.push(
      createStripeProvider({ ...config.payments.stripe, timeoutMs, webhookSecret: secrets.stripe }),
    );
  }
  return providers;
};

// ---------- health (circuit breaker) ----------

export type ProviderHealthStatus = "HEALTHY" | "DEGRADED" | "DOWN";

const healthStatus = (config: PaymentProviderConfigDocument, now = new Date()) => {
  if (config.health.openedUntil && config.health.openedUntil > now) return "DOWN";
  return config.health.consecutiveFailures > 0 ? "DEGRADED" : "HEALTHY";
};

// settings for a provider nobody has configured yet
const defaults = (provider: PaymentProviderName) => ({
  enabled: true,
  priority: DEFAULT_PRIORITY[provider],
  currencies: [...PROVIDER_CAPABILITIES[provider].currencies],
  countries: [],
  methods: [...PROVIDER_CAPABILITIES[provider].methods],
});

// only "no answer" counts against a provider; a clear "no" means it is up
export const recordProviderResult = async (
  provider: PaymentProviderName,
  error: unknown,
  deps: Pick<PaymentDeps, "config" | "logger">,
) => {
  const now = new Date();
  try {
    if (!isProviderError(error) || error.kind !== "UNCERTAIN") {
      // one write only when it was failing, so healthy traffic costs nothing
      await PaymentProviderConfig.updateOne(
        { provider, "health.consecutiveFailures": mongoose.trusted({ $gt: 0 }) },
        {
          $set: {
            "health.consecutiveFailures": 0,
            "health.openedUntil": null,
            "health.lastSuccessAt": now,
          },
        },
      );
      return;
    }
    const { failureThreshold, cooldownSeconds } = deps.config.payments.health;
    await loadProviderConfigs();
    const updated = await PaymentProviderConfig.findOneAndUpdate(
      { provider },
      {
        $inc: { "health.consecutiveFailures": 1 },
        $set: { "health.lastFailureAt": now, "health.lastError": error.message.slice(0, 200) },
      },
      { returnDocument: "after" },
    );
    if (updated && updated.health.consecutiveFailures >= failureThreshold) {
      await PaymentProviderConfig.updateOne(
        { provider },
        { $set: { "health.openedUntil": new Date(now.getTime() + cooldownSeconds * 1000) } },
      );
      deps.logger.warn(
        { provider, failures: updated.health.consecutiveFailures, cooldownSeconds },
        "Payment provider marked down: no new payments are routed to it",
      );
    }
  } catch (recordError) {
    // health is advice for routing; it must never break a payment
    deps.logger.warn({ err: recordError, provider }, "Could not record provider health");
  }
};

// every call to the provider reports how it went (verifyPayment and parseWebhook
// are local maths)
export const withHealthTracking = (
  provider: PaymentProvider,
  record: (error: unknown) => Promise<void>,
): PaymentProvider => {
  const track =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      try {
        const result = await call(...args);
        await record(null);
        return result;
      } catch (error) {
        await record(error);
        throw error;
      }
    };
  return {
    ...provider,
    createOrder: track(provider.createOrder),
    fetchOrder: track(provider.fetchOrder),
    cancelOrder: track(provider.cancelOrder),
    fetchPayment: track(provider.fetchPayment),
    fetchOrderPayments: track(provider.fetchOrderPayments),
    capturePayment: track(provider.capturePayment),
    createRefund: track(provider.createRefund),
    fetchRefund: track(provider.fetchRefund),
    fetchPaymentRefunds: track(provider.fetchPaymentRefunds),
    createTransfer: track(provider.createTransfer),
    fetchTransfer: track(provider.fetchTransfer),
    listTransfers: track(provider.listTransfers),
    fetchSettlementItems: track(provider.fetchSettlementItems),
  };
};

export const buildPaymentDeps = (
  config: AppConfig,
  logger: Logger,
  providers: readonly PaymentProvider[],
): PaymentDeps => {
  const base = { config, logger };
  return {
    ...base,
    providers: new Map(
      providers.map((p) => [
        p.name,
        withHealthTracking(p, (error) => recordProviderResult(p.name, error, base)),
      ]),
    ),
  };
};

// ---------- configs and routing ----------

// one document per provider, created with defaults the first time
export const loadProviderConfigs = async () => {
  const existing = await PaymentProviderConfig.find();
  const missing = PAYMENT_PROVIDERS.filter((name) => !existing.some((c) => c.provider === name));
  for (const name of missing) {
    try {
      await PaymentProviderConfig.create({ provider: name, ...defaults(name) });
    } catch (error) {
      // another request created it first
      if (!isDuplicateKeyError(error)) throw error;
    }
  }
  return missing.length > 0 ? PaymentProviderConfig.find() : existing;
};

const intersect = <T extends string>(allowed: readonly T[], wanted: readonly string[]) =>
  allowed.filter((value) => wanted.includes(value));

const toCandidate = (
  config: PaymentProviderConfigDocument,
  deps: PaymentDeps,
  now: Date,
): RoutingCandidate => {
  const name = config.provider;
  const capabilities = PROVIDER_CAPABILITIES[name];
  return {
    name,
    configured: deps.providers.has(name),
    enabled: config.enabled,
    priority: config.priority,
    currencies: intersect(capabilities.currencies, config.currencies),
    countries: config.countries,
    methods: intersect(capabilities.methods, config.methods),
    healthy: healthStatus(config, now) !== "DOWN",
  };
};

export const chooseProvider = async (deps: PaymentDeps, request: RoutingRequest) => {
  const now = new Date();
  const configs = await loadProviderConfigs();
  return routePayment(
    configs.map((c) => toCandidate(c, deps, now)),
    request,
  );
};

// ---------- admin ----------

const toProviderConfigResponse = (config: PaymentProviderConfigDocument, deps: PaymentDeps) => ({
  provider: config.provider,
  configured: deps.providers.has(config.provider),
  // test or live keys (never the keys themselves)
  mode: (() => {
    const key = deps.providers.get(config.provider)?.publicKey;
    if (!key) return null;
    return key.includes("_live_") ? "LIVE" : "TEST";
  })(),
  enabled: config.enabled,
  priority: config.priority,
  currencies: config.currencies,
  countries: config.countries,
  methods: config.methods,
  capabilities: PROVIDER_CAPABILITIES[config.provider],
  health: {
    status: healthStatus(config),
    consecutiveFailures: config.health.consecutiveFailures,
    lastFailureAt: config.health.lastFailureAt ? config.health.lastFailureAt.toISOString() : null,
    lastSuccessAt: config.health.lastSuccessAt ? config.health.lastSuccessAt.toISOString() : null,
    lastError: config.health.lastError ?? null,
    openedUntil: config.health.openedUntil ? config.health.openedUntil.toISOString() : null,
  },
  updatedAt: config.updatedAt.toISOString(),
});

export const providerParamsSchema = z.object({ provider: z.enum(PAYMENT_PROVIDERS) });

export const updateProviderConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    priority: z.number().int().min(0).max(1000).optional(),
    currencies: z.array(z.enum(SUPPORTED_CURRENCIES)).max(10).optional(),
    countries: z
      .array(
        z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z]{2}$/, "Use 2-letter ISO country codes"),
      )
      .max(250)
      .optional(),
    methods: z.array(z.enum(PAYMENT_METHODS)).max(10).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Nothing to update");

export const routingPreviewQuerySchema = z.object({
  currency: z.enum(SUPPORTED_CURRENCIES),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
});

export const listProviderConfigs = async (deps: PaymentDeps) =>
  (await loadProviderConfigs())
    .sort((a, b) => a.priority - b.priority || a.provider.localeCompare(b.provider))
    .map((c) => toProviderConfigResponse(c, deps));

const findConfig = async (provider: PaymentProviderName) => {
  await loadProviderConfigs();
  const config = await PaymentProviderConfig.findOne({ provider });
  if (!config) throw notFound("Provider not found");
  return config;
};

export const updateProviderConfig = async (
  actor: AuthUser,
  provider: PaymentProviderName,
  input: z.infer<typeof updateProviderConfigSchema>,
  meta: RequestMeta,
  deps: PaymentDeps,
) => {
  const capabilities = PROVIDER_CAPABILITIES[provider];
  // admins can narrow what a provider does, never promise what it cannot do
  const badCurrency = input.currencies?.find((c) => !capabilities.currencies.includes(c));
  if (badCurrency) throw badRequest(`${provider} cannot take ${badCurrency} payments here`);
  const badMethod = input.methods?.find((m) => !capabilities.methods.includes(m));
  if (badMethod) throw badRequest(`${provider} does not support ${badMethod}`);

  const before = await findConfig(provider);
  const changes = {
    ...input,
    ...(input.countries ? { countries: [...new Set(input.countries)] } : {}),
  };
  const updated = await PaymentProviderConfig.findOneAndUpdate(
    { provider },
    { $set: { ...changes, updatedBy: actor.id } },
    { returnDocument: "after", runValidators: true },
  );
  if (!updated) throw notFound("Provider not found");
  await recordAudit({
    actorId: actor.id,
    action: "payment_provider.updated",
    targetType: "PaymentProviderConfig",
    targetId: provider,
    metadata: {
      before: {
        enabled: before.enabled,
        priority: before.priority,
        currencies: before.currencies,
        countries: before.countries,
        methods: before.methods,
      },
      changes,
    },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return toProviderConfigResponse(updated, deps);
};

// an admin closes the circuit by hand (e.g. after the provider confirms an outage is over)
export const resetProviderHealth = async (
  actor: AuthUser,
  provider: PaymentProviderName,
  meta: RequestMeta,
  deps: PaymentDeps,
) => {
  await findConfig(provider);
  const updated = await PaymentProviderConfig.findOneAndUpdate(
    { provider },
    { $set: { "health.consecutiveFailures": 0, "health.openedUntil": null } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound("Provider not found");
  await recordAudit({
    actorId: actor.id,
    action: "payment_provider.health_reset",
    targetType: "PaymentProviderConfig",
    targetId: provider,
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return toProviderConfigResponse(updated, deps);
};

// which provider a payment would get right now, and why the others would not
export const previewRouting = (
  deps: PaymentDeps,
  query: { currency: string; country?: string; method?: PaymentMethod },
) =>
  chooseProvider(deps, {
    currency: query.currency,
    country: query.country ?? null,
    method: query.method ?? null,
  });
