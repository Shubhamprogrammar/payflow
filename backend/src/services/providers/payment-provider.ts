import type { CurrencyCode, PaymentMethod, PaymentProviderName } from "../../config/constants.js";

// the one place with an interface: payment logic talks to this, never to a
// provider's api directly. each adapter (razorpay, stripe) turns its provider's
// replies into these types and keeps its own urls, signatures and errors.

// what a provider can do at all. admins can narrow it (payment-provider configs),
// never widen it.
export interface ProviderCapabilities {
  currencies: readonly CurrencyCode[];
  methods: readonly PaymentMethod[];
  // the provider can close an order so nothing more can be paid on it
  cancelOrder: boolean;
  // the browser needs a secret from the order to pay (stripe's client_secret)
  clientSecret: boolean;
}

export interface CreateProviderOrderInput {
  amountPaise: number;
  currency: CurrencyCode;
  // our id, saved on the provider side so an order can be traced back
  receipt: string;
  notes: Record<string, string>;
  // after this many minutes an uncaptured authorisation is released by the provider
  captureWithinMinutes: number;
  // sent to providers that support it, so a retried call cannot create two orders
  idempotencyKey: string;
}

export interface ProviderOrder {
  id: string;
  amountPaise: number;
  currency: string;
  status: "CREATED" | "ATTEMPTED" | "PAID" | "CANCELLED";
  // only for providers with capabilities.clientSecret; never stored or logged
  clientSecret: string | null;
}

export interface ProviderPayment {
  id: string;
  orderId: string | null;
  amountPaise: number;
  currency: string;
  status: "CREATED" | "AUTHORIZED" | "CAPTURED" | "REFUNDED" | "FAILED";
  method: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  createdAt: Date;
}

// what the customer's browser gets back from the provider's checkout
export interface VerifyPaymentInput {
  orderId: string;
  paymentId: string;
  signature: string;
}

export interface CreateRefundInput {
  paymentId: string;
  amountPaise: number;
  // our refund id, saved on the provider side: after a lost reply we find the
  // refund again by it instead of refunding twice
  receipt: string;
  notes: Record<string, string>;
  idempotencyKey: string;
}

export interface ProviderRefund {
  id: string;
  paymentId: string;
  amountPaise: number;
  status: "PENDING" | "PROCESSED" | "FAILED";
  // the receipt we sent (null for refunds made in the provider's dashboard)
  receipt: string | null;
}

// a webhook as it arrived: the exact bytes (signatures cover them) and the headers
export interface WebhookInput {
  rawBody: Buffer;
  header: (name: string) => string | undefined;
  now: Date;
}

// what a webhook is about. only ids: the processor always asks the provider for
// the current state, so events arriving late or out of order cannot undo anything.
export interface ProviderWebhookEvent {
  // the provider's event id, used to drop duplicates
  id: string;
  // the provider's own event name, e.g. payment.captured or charge.refunded
  type: string;
  occurredAt: Date;
  object: "PAYMENT" | "REFUND" | "OTHER";
  providerOrderId: string | null;
  providerPaymentId: string | null;
  providerRefundId: string | null;
  // our refund id when the provider echoes it back
  refundReceipt: string | null;
}

export type WebhookParseResult =
  | { ok: true; event: ProviderWebhookEvent }
  | { ok: false; reason: "NOT_CONFIGURED" | "BAD_SIGNATURE" | "MALFORMED" };

export interface PaymentProvider {
  name: PaymentProviderName;
  // safe to send to the browser (it opens the provider's checkout with it)
  publicKey: string;
  capabilities: ProviderCapabilities;
  createOrder: (input: CreateProviderOrderInput) => Promise<ProviderOrder>;
  fetchOrder: (orderId: string) => Promise<ProviderOrder>;
  // closes the order so nothing more can be paid on it.
  // false when the provider has no such call (see capabilities.cancelOrder).
  cancelOrder: (orderId: string) => Promise<boolean>;
  fetchPayment: (paymentId: string) => Promise<ProviderPayment>;
  // every try made against one order (used to reconcile)
  fetchOrderPayments: (orderId: string) => Promise<ProviderPayment[]>;
  capturePayment: (
    paymentId: string,
    amountPaise: number,
    currency: string,
  ) => Promise<ProviderPayment>;
  // checks a signature the browser sent; true only if the provider made it.
  // providers without browser signatures (stripe) always answer false, and the
  // payment is then confirmed only by asking the provider.
  verifyPayment: (input: VerifyPaymentInput) => Promise<boolean>;
  createRefund: (input: CreateRefundInput) => Promise<ProviderRefund>;
  fetchRefund: (refundId: string) => Promise<ProviderRefund>;
  // every refund made on one payment (used to find a refund whose reply was lost)
  fetchPaymentRefunds: (paymentId: string) => Promise<ProviderRefund[]>;
  // checks the signature and reads the event. local work only, no provider call.
  parseWebhook: (input: WebhookInput) => WebhookParseResult;
}

// REJECTED:  the provider answered and said no. safe to treat as "did not happen".
// UNCERTAIN: timeout, network error or a 5xx. the call MAY have worked, so the
//            caller must check again later and never assume it failed.
export type ProviderErrorKind = "REJECTED" | "UNCERTAIN";

export interface ProviderError extends Error {
  isProviderError: true;
  kind: ProviderErrorKind;
  provider: PaymentProviderName;
  // the provider's own code, e.g. BAD_REQUEST_ERROR or card_declined
  providerCode: string | null;
}

export const createProviderError = (
  provider: PaymentProviderName,
  kind: ProviderErrorKind,
  message: string,
  providerCode: string | null = null,
  cause?: unknown,
): ProviderError =>
  Object.assign(new Error(message, cause === undefined ? undefined : { cause }), {
    name: "ProviderError",
    isProviderError: true as const,
    kind,
    provider,
    providerCode,
  });

export const isProviderError = (error: unknown): error is ProviderError =>
  error instanceof Error && (error as Partial<ProviderError>).isProviderError === true;
