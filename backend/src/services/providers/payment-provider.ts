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
  // can move money from our balance to a seller's linked account (razorpay route)
  transfers: boolean;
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
  // what the provider kept from a captured payment (null = not known yet)
  feePaise: number | null;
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

// money to a seller's linked account (razorpay route), from our balance
export interface CreateTransferInput {
  // the seller's linked account at the provider (razorpay "acc_...")
  accountId: string;
  amountPaise: number;
  currency: CurrencyCode;
  // our transfer id, saved on the provider side: after a lost reply we find the
  // transfer again by it instead of paying twice
  receipt: string;
  notes: Record<string, string>;
}

export interface ProviderTransfer {
  id: string;
  accountId: string;
  amountPaise: number;
  currency: string;
  // PENDING = sent, not moved yet; PROCESSED = in the seller's account
  status: "PENDING" | "PROCESSED" | "FAILED" | "REVERSED";
  // the provider confirmed it reached the seller's bank
  settled: boolean;
  receipt: string | null;
  createdAt: Date;
}

// one line of the provider's settlement report: money it settled (or will settle)
// to us, with the fee it kept
export interface ProviderSettlementItem {
  type: "PAYMENT" | "REFUND" | "TRANSFER" | "OTHER";
  // the provider's payment / refund / transfer id
  entityId: string;
  // always positive
  amountPaise: number;
  feePaise: number | null;
  currency: string;
  settled: boolean;
  settlementId: string | null;
  createdAt: Date;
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
  // payouts (capabilities.transfers); providers without them refuse (REJECTED)
  createTransfer: (input: CreateTransferInput) => Promise<ProviderTransfer>;
  fetchTransfer: (transferId: string) => Promise<ProviderTransfer>;
  // transfers created in [from, to): finds one whose reply was lost, and reconciles
  listTransfers: (from: Date, to: Date) => Promise<ProviderTransfer[]>;
  // the settlement report for [from, to): what the provider settled to us and its fees
  fetchSettlementItems: (from: Date, to: Date) => Promise<ProviderSettlementItem[]>;
}

// REJECTED:  the provider answered and said no. safe to treat as "did not happen".
// UNCERTAIN: timeout, network error or a 5xx. the call MAY have worked, so the
//            caller must check again later and never assume it failed.
export type ProviderErrorKind = "REJECTED" | "UNCERTAIN";

export interface ProviderError extends Error {
  isProviderError: true;
  kind: ProviderErrorKind;
  // SIMULATOR: the payout simulator (services/payout-simulator) fails the same way
  provider: PaymentProviderName | "SIMULATOR";
  // the provider's own code, e.g. BAD_REQUEST_ERROR or card_declined
  providerCode: string | null;
}

export const createProviderError = (
  provider: PaymentProviderName | "SIMULATOR",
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
