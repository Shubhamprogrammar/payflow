import { createHmac, timingSafeEqual } from "node:crypto";
import {
  createProviderError,
  type PaymentProvider,
  type ProviderCapabilities,
  type ProviderOrder,
  type ProviderPayment,
  type ProviderRefund,
  type WebhookInput,
  type WebhookParseResult,
} from "./payment-provider.js";

// stripe over its plain rest api (no sdk), like the razorpay adapter.
// how stripe maps onto our types:
//   PaymentIntent (pi_...) -> provider order   (created with capture_method=manual)
//   Charge (ch_...)        -> provider payment (one per try)
// the browser confirms the PaymentIntent with stripe.js and its client_secret;
// stripe has no browser signature, so a payment is only believed after we fetch it.

interface StripeOptions {
  secretKey: string;
  publishableKey: string;
  timeoutMs: number;
  // whsec_... from the webhook endpoint in the dashboard; without it webhooks are refused
  webhookSecret?: string;
  // tests pass a fake
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

// pinned so stripe's replies keep the shape this file expects (the version the
// official stripe-node package was built for when this adapter was written)
export const STRIPE_API_VERSION = "2026-11-18.endive";

export const STRIPE_CAPABILITIES: ProviderCapabilities = {
  currencies: ["USD", "INR"],
  methods: ["CARD"],
  cancelOrder: true,
  clientSecret: true,
};

interface StripeIntentBody {
  id: string;
  amount: number;
  currency: string;
  status: string;
  client_secret: string | null;
}

interface StripeChargeBody {
  id: string;
  payment_intent: string | null;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  refunded: boolean;
  failure_code: string | null;
  failure_message: string | null;
  payment_method_details?: { type?: string } | null;
  created: number;
}

interface StripeRefundBody {
  id: string;
  charge: string | null;
  amount: number;
  status: string | null;
  metadata?: Record<string, string> | null;
}

interface StripeEventBody {
  id?: string;
  type?: string;
  created?: number;
  data?: {
    object?: {
      id?: string;
      object?: string;
      payment_intent?: string | null;
      charge?: string | null;
      metadata?: Record<string, string> | null;
    };
  };
}

// stripe refuses events signed more than 5 minutes ago (replayed requests)
export const STRIPE_WEBHOOK_TOLERANCE_SECONDS = 300;

type FormValue = string | number | boolean | undefined | { [key: string]: FormValue };

// stripe takes form fields, nested ones as metadata[key]=value
export const toForm = (data: Record<string, FormValue>, prefix = ""): string[] =>
  Object.entries(data).flatMap(([key, value]) => {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value === undefined) return [];
    if (typeof value === "object") return toForm(value, name);
    return [`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`];
  });

const toOrder = (intent: StripeIntentBody): ProviderOrder => {
  let status: ProviderOrder["status"] = "CREATED";
  if (intent.status === "canceled") status = "CANCELLED";
  else if (intent.status === "succeeded") status = "PAID";
  else if (intent.status === "requires_capture" || intent.status === "processing") {
    status = "ATTEMPTED";
  }
  return {
    id: intent.id,
    amountPaise: intent.amount,
    currency: intent.currency.toUpperCase(),
    status,
    clientSecret: intent.client_secret,
  };
};

const toPayment = (charge: StripeChargeBody): ProviderPayment => {
  let status: ProviderPayment["status"];
  if (charge.status === "failed") status = "FAILED";
  else if (charge.status === "pending") status = "CREATED";
  else if (charge.status === "succeeded") {
    // an uncaptured authorisation that was cancelled also shows as refunded
    if (charge.refunded) status = "REFUNDED";
    else status = charge.captured ? "CAPTURED" : "AUTHORIZED";
  } else {
    // an unknown status must never be read as success
    throw createProviderError("STRIPE", "UNCERTAIN", `Unknown charge status "${charge.status}"`);
  }
  return {
    id: charge.id,
    orderId: charge.payment_intent,
    amountPaise: charge.amount,
    currency: charge.currency.toUpperCase(),
    status,
    method: charge.payment_method_details?.type ?? null,
    errorCode: charge.failure_code,
    errorDescription: charge.failure_message,
    createdAt: new Date(charge.created * 1000),
  };
};

const toRefund = (refund: StripeRefundBody): ProviderRefund => {
  let status: ProviderRefund["status"] = "PENDING";
  if (refund.status === "succeeded") status = "PROCESSED";
  else if (refund.status === "failed" || refund.status === "canceled") status = "FAILED";
  return {
    id: refund.id,
    paymentId: refund.charge ?? "",
    amountPaise: refund.amount,
    status,
    receipt: refund.metadata?.receipt ?? null,
  };
};

// Stripe-Signature: t=<unix time>,v1=<hmac sha256 of "t.body">[,v1=...]
export const stripeWebhookSignature = (secret: string, timestamp: number, rawBody: Buffer) =>
  createHmac("sha256", secret)
    .update(`${String(timestamp)}.`)
    .update(rawBody)
    .digest("hex");

export const parseStripeWebhook = (
  input: WebhookInput,
  secret: string | undefined,
): WebhookParseResult => {
  if (!secret) return { ok: false, reason: "NOT_CONFIGURED" };
  const parts = (input.header("stripe-signature") ?? "").split(",").map((p) => p.split("="));
  const timestamp = Number(parts.find(([k]) => k === "t")?.[1]);
  const given = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isInteger(timestamp) || given.length === 0) {
    return { ok: false, reason: "BAD_SIGNATURE" };
  }
  const age = Math.abs(input.now.getTime() / 1000 - timestamp);
  if (age > STRIPE_WEBHOOK_TOLERANCE_SECONDS) return { ok: false, reason: "BAD_SIGNATURE" };
  const expected = Buffer.from(stripeWebhookSignature(secret, timestamp, input.rawBody));
  const valid = given.some((sig) => {
    const b = Buffer.from(sig);
    return b.length === expected.length && timingSafeEqual(b, expected);
  });
  if (!valid) return { ok: false, reason: "BAD_SIGNATURE" };

  let body: StripeEventBody;
  try {
    body = JSON.parse(input.rawBody.toString("utf8")) as StripeEventBody;
  } catch {
    return { ok: false, reason: "MALFORMED" };
  }
  const object = body.data?.object;
  if (typeof body.id !== "string" || typeof body.type !== "string" || !object) {
    return { ok: false, reason: "MALFORMED" };
  }
  const type = body.type;
  const event = {
    id: body.id,
    type,
    occurredAt: body.created ? new Date(body.created * 1000) : input.now,
    providerOrderId: null as string | null,
    providerPaymentId: null as string | null,
    providerRefundId: null as string | null,
    refundReceipt: null as string | null,
  };
  if (type.startsWith("refund.") || type.startsWith("charge.refund.")) {
    // the object is a refund
    return {
      ok: true,
      event: {
        ...event,
        object: "REFUND",
        providerPaymentId: object.charge ?? null,
        providerRefundId: object.id ?? null,
        refundReceipt: object.metadata?.receipt ?? null,
      },
    };
  }
  if (type === "charge.refunded") {
    // the object is the charge: re-check every refund of it
    return {
      ok: true,
      event: { ...event, object: "REFUND", providerPaymentId: object.id ?? null },
    };
  }
  if (type.startsWith("charge.")) {
    return {
      ok: true,
      event: {
        ...event,
        object: "PAYMENT",
        providerOrderId: object.payment_intent ?? null,
        providerPaymentId: object.id ?? null,
      },
    };
  }
  if (type.startsWith("payment_intent.")) {
    return { ok: true, event: { ...event, object: "PAYMENT", providerOrderId: object.id ?? null } };
  }
  return { ok: true, event: { ...event, object: "OTHER" } };
};

export const createStripeProvider = ({
  secretKey,
  publishableKey,
  timeoutMs,
  webhookSecret,
  fetchImpl = fetch,
  baseUrl = "https://api.stripe.com/v1",
}: StripeOptions): PaymentProvider => {
  const call = async <T>(
    method: "GET" | "POST",
    path: string,
    form?: Record<string, FormValue>,
    idempotencyKey?: string,
  ): Promise<T> => {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${secretKey}`,
          "stripe-version": STRIPE_API_VERSION,
          ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
          // stripe replays the first answer for a repeated key: a retried
          // create or capture can never happen twice
          ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        },
        body: form ? toForm(form).join("&") : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw createProviderError("STRIPE", "UNCERTAIN", "Stripe did not answer", null, error);
    }

    const data = (await res.json().catch(() => null)) as
      (T & { error?: { code?: string; message?: string } }) | null;
    if (res.ok && data) return data;

    const code = data?.error?.code ?? null;
    const message = data?.error?.message ?? `Stripe answered ${String(res.status)}`;
    // 409 = the same idempotency key is still running, or a lock timeout: try later
    const unsure = res.status >= 500 || res.status === 429 || res.status === 409 || !data;
    throw createProviderError("STRIPE", unsure ? "UNCERTAIN" : "REJECTED", message, code);
  };

  const fetchCharge = async (chargeId: string) =>
    call<StripeChargeBody>("GET", `/charges/${encodeURIComponent(chargeId)}`);

  return {
    name: "STRIPE",
    publicKey: publishableKey,
    capabilities: STRIPE_CAPABILITIES,

    createOrder: async (input) =>
      toOrder(
        await call<StripeIntentBody>(
          "POST",
          "/payment_intents",
          {
            amount: input.amountPaise,
            currency: input.currency.toLowerCase(),
            // we capture ourselves, only while the checkout still holds the stock.
            // an authorisation we never capture is released by stripe.
            capture_method: "manual",
            automatic_payment_methods: { enabled: true },
            description: `PayFlow ${input.receipt}`,
            metadata: { ...input.notes, receipt: input.receipt },
          },
          input.idempotencyKey,
        ),
      ),

    fetchOrder: async (orderId) =>
      toOrder(
        await call<StripeIntentBody>("GET", `/payment_intents/${encodeURIComponent(orderId)}`),
      ),

    cancelOrder: async (orderId) => {
      try {
        await call("POST", `/payment_intents/${encodeURIComponent(orderId)}/cancel`, {});
        return true;
      } catch (error) {
        // refused because it is already cancelled is fine; anything else is not
        const intent = await call<StripeIntentBody>(
          "GET",
          `/payment_intents/${encodeURIComponent(orderId)}`,
        );
        if (intent.status === "canceled") return true;
        throw error;
      }
    },

    fetchPayment: async (paymentId) => toPayment(await fetchCharge(paymentId)),

    fetchOrderPayments: async (orderId) => {
      const list = await call<{ data: StripeChargeBody[] }>(
        "GET",
        `/charges?payment_intent=${encodeURIComponent(orderId)}&limit=100`,
      );
      return list.data.map(toPayment);
    },

    // stripe captures the PaymentIntent, not the charge
    capturePayment: async (paymentId, amountPaise, currency) => {
      const charge = await fetchCharge(paymentId);
      if (!charge.payment_intent || charge.currency.toUpperCase() !== currency) {
        throw createProviderError("STRIPE", "REJECTED", "Charge cannot be captured here");
      }
      await call(
        "POST",
        `/payment_intents/${encodeURIComponent(charge.payment_intent)}/capture`,
        { amount_to_capture: amountPaise },
        `capture-${paymentId}`,
      );
      return toPayment(await fetchCharge(paymentId));
    },

    verifyPayment: () => Promise.resolve(false),

    createRefund: async (input) =>
      toRefund(
        await call<StripeRefundBody>(
          "POST",
          "/refunds",
          {
            charge: input.paymentId,
            amount: input.amountPaise,
            metadata: { ...input.notes, receipt: input.receipt },
          },
          input.idempotencyKey,
        ),
      ),

    fetchRefund: async (refundId) =>
      toRefund(await call<StripeRefundBody>("GET", `/refunds/${encodeURIComponent(refundId)}`)),

    fetchPaymentRefunds: async (paymentId) => {
      const list = await call<{ data: StripeRefundBody[] }>(
        "GET",
        `/refunds?charge=${encodeURIComponent(paymentId)}&limit=100`,
      );
      return list.data.map(toRefund);
    },

    parseWebhook: (input) => parseStripeWebhook(input, webhookSecret),
  };
};
