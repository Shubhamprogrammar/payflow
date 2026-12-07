import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  createProviderError,
  type PaymentProvider,
  type ProviderCapabilities,
  type ProviderOrder,
  type ProviderPayment,
  type ProviderRefund,
  type ProviderSettlementItem,
  type ProviderTransfer,
  type WebhookInput,
  type WebhookParseResult,
} from "./payment-provider.js";

// razorpay over its plain rest api (no sdk): small, typed and easy to fake in tests.
// everything razorpay-specific (urls, field names, signatures, errors) stays here.

interface RazorpayOptions {
  keyId: string;
  keySecret: string;
  timeoutMs: number;
  // set in the dashboard (Settings -> Webhooks); without it webhooks are refused
  webhookSecret?: string;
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
  // set once captured, gst on the fee included
  fee?: number | null;
  created_at: number;
}

interface RazorpayRefundBody {
  id: string;
  payment_id: string;
  amount: number;
  status: string;
  receipt?: string | null;
}

interface RazorpayWebhookBody {
  event?: string;
  created_at?: number;
  payload?: {
    payment?: { entity?: { id?: string; order_id?: string | null } };
    order?: { entity?: { id?: string } };
    refund?: { entity?: { id?: string; payment_id?: string; receipt?: string | null } };
  };
}

// rupees only here: international payments need extra approval from razorpay
export const RAZORPAY_CAPABILITIES: ProviderCapabilities = {
  currencies: ["INR"],
  methods: ["CARD", "UPI", "NETBANKING", "WALLET"],
  // razorpay orders cannot be closed; an abandoned order is safe because we
  // never capture on it (manual capture)
  cancelOrder: false,
  clientSecret: false,
  // route: needs to be enabled on the account, and a linked account per seller
  transfers: true,
};

// route transfer entity
interface RazorpayTransferBody {
  id: string;
  recipient: string;
  amount: number;
  currency: string;
  status?: string | null;
  settlement_status?: string | null;
  notes?: Record<string, string> | unknown[] | null;
  created_at: number;
}

// one line of /settlements/recon/combined
interface RazorpayReconItem {
  entity_id: string;
  type: string;
  amount: number;
  fee?: number | null;
  currency: string;
  settled?: boolean | null;
  settlement_id?: string | null;
  created_at: number;
}

// "processed" means the money is in the linked account; "settled" that razorpay
// paid it out to the seller's bank. anything unknown is treated as not done yet.
const toTransfer = (body: RazorpayTransferBody): ProviderTransfer => {
  let status: ProviderTransfer["status"] = "PENDING";
  if (body.status === "processed") status = "PROCESSED";
  else if (body.status === "failed") status = "FAILED";
  else if (body.status === "reversed") status = "REVERSED";
  // razorpay sends notes as [] when there are none
  const notes = body.notes && !Array.isArray(body.notes) ? body.notes : {};
  return {
    id: body.id,
    accountId: body.recipient,
    amountPaise: body.amount,
    currency: body.currency,
    status,
    settled: body.settlement_status === "settled",
    receipt: typeof notes.receipt === "string" ? notes.receipt : null,
    createdAt: new Date(body.created_at * 1000),
  };
};

const RECON_TYPES: Record<string, ProviderSettlementItem["type"]> = {
  payment: "PAYMENT",
  refund: "REFUND",
  transfer: "TRANSFER",
};

const toSettlementItem = (item: RazorpayReconItem): ProviderSettlementItem => ({
  type: RECON_TYPES[item.type] ?? "OTHER",
  entityId: item.entity_id,
  amountPaise: Math.abs(item.amount),
  feePaise: typeof item.fee === "number" ? item.fee : null,
  currency: item.currency,
  settled: item.settled === true,
  settlementId: item.settlement_id ?? null,
  createdAt: new Date(item.created_at * 1000),
});

const PAGE = 100;
// a guard so a provider bug cannot keep us paging forever
const MAX_PAGES = 50;
const DAY_MS = 86_400_000;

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
    feePaise: typeof body.fee === "number" ? body.fee : null,
    createdAt: new Date(body.created_at * 1000),
  };
};

const toRefund = (body: RazorpayRefundBody): ProviderRefund => ({
  id: body.id,
  paymentId: body.payment_id,
  amountPaise: body.amount,
  status: REFUND_STATUS[body.status] ?? "PENDING",
  receipt: body.receipt ?? null,
});

// constant-time compare of two hex strings, so a signature cannot be guessed byte by byte
const sameHex = (expected: string, given: string) => {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
};

// razorpay signs the raw body with the webhook secret (hmac sha256, hex) in
// X-Razorpay-Signature, and gives each event an id in X-Razorpay-Event-Id
export const parseRazorpayWebhook = (
  input: WebhookInput,
  secret: string | undefined,
): WebhookParseResult => {
  if (!secret) return { ok: false, reason: "NOT_CONFIGURED" };
  const signature = input.header("x-razorpay-signature") ?? "";
  const expected = createHmac("sha256", secret).update(input.rawBody).digest("hex");
  if (!sameHex(expected, signature)) return { ok: false, reason: "BAD_SIGNATURE" };

  let body: RazorpayWebhookBody;
  try {
    body = JSON.parse(input.rawBody.toString("utf8")) as RazorpayWebhookBody;
  } catch {
    return { ok: false, reason: "MALFORMED" };
  }
  if (typeof body.event !== "string") return { ok: false, reason: "MALFORMED" };

  const payment = body.payload?.payment?.entity;
  const refund = body.payload?.refund?.entity;
  let object: "PAYMENT" | "REFUND" | "OTHER" = "OTHER";
  if (body.event.startsWith("refund.")) object = "REFUND";
  else if (body.event.startsWith("payment.") || body.event === "order.paid") object = "PAYMENT";
  return {
    ok: true,
    event: {
      // older accounts may not send the header: the body hash is unique enough
      id:
        input.header("x-razorpay-event-id") ??
        `sha256_${createHash("sha256").update(input.rawBody).digest("hex")}`,
      type: body.event,
      occurredAt: body.created_at ? new Date(body.created_at * 1000) : input.now,
      object,
      providerOrderId: payment?.order_id ?? body.payload?.order?.entity?.id ?? null,
      providerPaymentId: payment?.id ?? refund?.payment_id ?? null,
      providerRefundId: refund?.id ?? null,
      refundReceipt: refund?.receipt ?? null,
    },
  };
};

// razorpay signs "order_id|payment_id" with the key secret (hmac sha256, hex)
export const razorpaySignature = (orderId: string, paymentId: string, keySecret: string) =>
  createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");

export const createRazorpayProvider = ({
  keyId,
  keySecret,
  timeoutMs,
  webhookSecret,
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
      const expected = razorpaySignature(input.orderId, input.paymentId, keySecret);
      return Promise.resolve(sameHex(expected, input.signature));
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

    fetchPaymentRefunds: async (paymentId) => {
      const list = await call<{ items: RazorpayRefundBody[] }>(
        "GET",
        `/payments/${encodeURIComponent(paymentId)}/refunds?count=100`,
      );
      return list.items.map(toRefund);
    },

    parseWebhook: (input) => parseRazorpayWebhook(input, webhookSecret),

    // route "direct transfer" from our balance to a linked account. razorpay has
    // no idempotency key here: our transfer id goes in the notes, and a transfer
    // whose reply was lost is found again with listTransfers before any re-send.
    createTransfer: async (input) =>
      toTransfer(
        await call<RazorpayTransferBody>("POST", "/transfers", {
          account: input.accountId,
          amount: input.amountPaise,
          currency: input.currency,
          notes: { ...input.notes, receipt: input.receipt },
        }),
      ),

    fetchTransfer: async (transferId) =>
      toTransfer(
        await call<RazorpayTransferBody>("GET", `/transfers/${encodeURIComponent(transferId)}`),
      ),

    listTransfers: async (from, to) => {
      const found: ProviderTransfer[] = [];
      const range = `from=${Math.floor(from.getTime() / 1000)}&to=${Math.floor(to.getTime() / 1000)}`;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const list = await call<{ items: RazorpayTransferBody[] }>(
          "GET",
          `/transfers?${range}&count=${PAGE}&skip=${page * PAGE}`,
        );
        found.push(...list.items.map(toTransfer));
        if (list.items.length < PAGE) break;
      }
      return found;
    },

    // the combined recon report is per day (payments, refunds, transfers, fees)
    fetchSettlementItems: async (from, to) => {
      const items: ProviderSettlementItem[] = [];
      for (let day = from.getTime(); day < to.getTime(); day += DAY_MS) {
        const d = new Date(day);
        const date = `year=${d.getUTCFullYear()}&month=${d.getUTCMonth() + 1}&day=${d.getUTCDate()}`;
        for (let page = 0; page < MAX_PAGES; page += 1) {
          const list = await call<{ items: RazorpayReconItem[] }>(
            "GET",
            `/settlements/recon/combined?${date}&count=${PAGE}&skip=${page * PAGE}`,
          );
          items.push(...list.items.map(toSettlementItem));
          if (list.items.length < PAGE) break;
        }
      }
      return items;
    },
  };
};
