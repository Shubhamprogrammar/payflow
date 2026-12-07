import { createHmac, timingSafeEqual } from "node:crypto";
import {
  createProviderError,
  type PaymentProvider,
  type ProviderCapabilities,
  type ProviderOrder,
  type ProviderPayment,
  type ProviderRefund,
} from "./payment-provider.js";

// razorpay over its plain rest api (no sdk): small, typed and easy to fake in tests.
// everything razorpay-specific (urls, field names, signatures, errors) stays here.

interface RazorpayOptions {
  keyId: string;
  keySecret: string;
  timeoutMs: number;
  // tests pass a fake
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

interface RazorpayOrderBody {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

interface RazorpayPaymentBody {
  id: string;
  order_id?: string | null;
  amount: number;
  currency: string;
  status: string;
  method?: string | null;
  error_code?: string | null;
  error_description?: string | null;
  created_at: number;
}

interface RazorpayRefundBody {
  id: string;
  payment_id: string;
  amount: number;
  status: string;
}

// rupees only here: international payments need extra approval from razorpay
export const RAZORPAY_CAPABILITIES: ProviderCapabilities = {
  currencies: ["INR"],
  methods: ["CARD", "UPI", "NETBANKING", "WALLET"],
  // razorpay orders cannot be closed; an abandoned order is safe because we
  // never capture on it (manual capture)
  cancelOrder: false,
  clientSecret: false,
};

const toOrder = (order: RazorpayOrderBody): ProviderOrder => ({
  id: order.id,
  amountPaise: order.amount,
  currency: order.currency,
  status: order.status === "paid" ? "PAID" : order.status === "attempted" ? "ATTEMPTED" : "CREATED",
  clientSecret: null,
});

const PAYMENT_STATUS: Record<string, ProviderPayment["status"]> = {
  created: "CREATED",
  authorized: "AUTHORIZED",
  captured: "CAPTURED",
  refunded: "REFUNDED",
  failed: "FAILED",
};

const REFUND_STATUS: Record<string, ProviderRefund["status"]> = {
  pending: "PENDING",
  processed: "PROCESSED",
  failed: "FAILED",
};

const toPayment = (body: RazorpayPaymentBody): ProviderPayment => {
  const status = PAYMENT_STATUS[body.status];
  // an unknown status must never be read as success
  if (!status) {
    throw createProviderError("RAZORPAY", "UNCERTAIN", `Unknown payment status "${body.status}"`);
  }
  return {
    id: body.id,
    orderId: body.order_id ?? null,
    amountPaise: body.amount,
    currency: body.currency,
    status,
    method: body.method ?? null,
    errorCode: body.error_code ?? null,
    errorDescription: body.error_description ?? null,
    createdAt: new Date(body.created_at * 1000),
  };
};

const toRefund = (body: RazorpayRefundBody): ProviderRefund => ({
  id: body.id,
  paymentId: body.payment_id,
  amountPaise: body.amount,
  status: REFUND_STATUS[body.status] ?? "PENDING",
});

// razorpay signs "order_id|payment_id" with the key secret (hmac sha256, hex)
export const razorpaySignature = (orderId: string, paymentId: string, keySecret: string) =>
  createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");

export const createRazorpayProvider = ({
  keyId,
  keySecret,
  timeoutMs,
  fetchImpl = fetch,
  baseUrl = "https://api.razorpay.com/v1",
}: RazorpayOptions): PaymentProvider => {
  const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;

  const call = async <T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> => {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      // timeout or network: the request may still have reached razorpay
      throw createProviderError("RAZORPAY", "UNCERTAIN", "Razorpay did not answer", null, error);
    }

    const data = (await res.json().catch(() => null)) as
      (T & { error?: { code?: string; description?: string } }) | null;
    if (res.ok && data) return data;

    const code = data?.error?.code ?? null;
    const message = data?.error?.description ?? `Razorpay answered ${String(res.status)}`;
    // 5xx and 429 mean "not sure / try later"; other 4xx are a clear no
    const kind = res.status >= 500 || res.status === 429 || !data ? "UNCERTAIN" : "REJECTED";
    throw createProviderError("RAZORPAY", kind, message, code);
  };

  return {
    name: "RAZORPAY",
    publicKey: keyId,
    capabilities: RAZORPAY_CAPABILITIES,

    // razorpay has no idempotency header; a duplicate order is harmless because
    // nobody can pay an order they were never shown
    createOrder: async (input) =>
      toOrder(
        await call<RazorpayOrderBody>("POST", "/orders", {
          amount: input.amountPaise,
          currency: input.currency,
          receipt: input.receipt,
          notes: input.notes,
          // we capture ourselves, only while the checkout still holds the stock.
          // an authorisation we never capture is released by razorpay.
          payment: {
            capture: "manual",
            capture_options: {
              manual_expiry_period: input.captureWithinMinutes,
              refund_speed: "optimum",
            },
          },
        }),
      ),

    fetchOrder: async (orderId) =>
      toOrder(await call<RazorpayOrderBody>("GET", `/orders/${encodeURIComponent(orderId)}`)),

    cancelOrder: () => Promise.resolve(false),

    fetchPayment: async (paymentId) =>
      toPayment(
        await call<RazorpayPaymentBody>("GET", `/payments/${encodeURIComponent(paymentId)}`),
      ),

    fetchOrderPayments: async (orderId) => {
      const list = await call<{ items: RazorpayPaymentBody[] }>(
        "GET",
        `/orders/${encodeURIComponent(orderId)}/payments`,
      );
      return list.items.map(toPayment);
    },

    capturePayment: async (paymentId, amountPaise, currency) =>
      toPayment(
        await call<RazorpayPaymentBody>(
          "POST",
          `/payments/${encodeURIComponent(paymentId)}/capture`,
          {
            amount: amountPaise,
            currency,
          },
        ),
      ),

    verifyPayment: (input) => {
      const expected = Buffer.from(razorpaySignature(input.orderId, input.paymentId, keySecret));
      const given = Buffer.from(input.signature);
      // constant-time compare, so the signature cannot be guessed byte by byte
      return Promise.resolve(expected.length === given.length && timingSafeEqual(expected, given));
    },

    createRefund: async (input) =>
      toRefund(
        await call<RazorpayRefundBody>(
          "POST",
          `/payments/${encodeURIComponent(input.paymentId)}/refund`,
          {
            amount: input.amountPaise,
            receipt: input.receipt,
            notes: input.notes,
            speed: "normal",
          },
        ),
      ),

    fetchRefund: async (refundId) =>
      toRefund(await call<RazorpayRefundBody>("GET", `/refunds/${encodeURIComponent(refundId)}`)),
  };
};
