import { createHmac, randomUUID } from "node:crypto";
import type { PaymentProviderName } from "../../src/config/constants.js";
import type {
  PaymentProvider,
  ProviderOrder,
  ProviderPayment,
  ProviderRefund,
} from "../../src/services/providers/payment-provider.js";
import { createProviderError } from "../../src/services/providers/payment-provider.js";
import {
  parseRazorpayWebhook,
  RAZORPAY_CAPABILITIES,
  razorpaySignature,
} from "../../src/services/providers/razorpay.provider.js";
import {
  parseStripeWebhook,
  STRIPE_CAPABILITIES,
  stripeWebhookSignature,
} from "../../src/services/providers/stripe.provider.js";

export const FAKE_WEBHOOK_SECRETS = { RAZORPAY: "fake_webhook_secret", STRIPE: "whsec_fake" };

// an in-memory razorpay or stripe: deterministic, and every failure mode can be
// switched on. `pay` plays the customer in the browser.
export const createFakeProvider = (name: PaymentProviderName = "RAZORPAY") => {
  const isStripe = name === "STRIPE";
  const secret = "fake_key_secret";
  const orders = new Map<string, ProviderOrder>();
  const payments = new Map<string, ProviderPayment>();
  const refunds = new Map<string, ProviderRefund>();
  const calls = { createOrder: 0, capture: 0, fetch: 0, cancel: 0, refund: 0 };
  const behaviour = {
    createOrder: "ok" as "ok" | "timeout" | "reject",
    // ok | timeout (nothing happened) | lost-reply (it worked, the answer got lost) | reject
    capture: "ok" as "ok" | "timeout" | "lost-reply" | "reject",
    // down = every read (and cancel) times out
    reads: "ok" as "ok" | "down",
    // ok | timeout (nothing happened) | lost-reply (refunded, the answer got lost) | reject
    refund: "ok" as "ok" | "timeout" | "lost-reply" | "reject",
    // the status a new refund gets (PENDING = settles later, see settleRefund)
    refundStatus: "PROCESSED" as ProviderRefund["status"],
  };
  let counter = 0;
  const nextId = (prefix: string) => {
    counter += 1;
    return `${prefix}_FAKE${name}${counter.toString().padStart(8, "0")}`;
  };
  const uncertain = () => createProviderError(name, "UNCERTAIN", "timed out");
  const rejected = (message: string) =>
    createProviderError(name, "REJECTED", message, "BAD_REQUEST_ERROR");
  const readable = () => {
    calls.fetch += 1;
    if (behaviour.reads === "down") throw uncertain();
  };
  const orderOrFail = (orderId: string) => {
    const order = orders.get(orderId);
    if (!order) throw rejected("no such order");
    return { ...order };
  };

  const provider: PaymentProvider = {
    name,
    publicKey: isStripe ? "pk_test_fakekey" : "rzp_test_fakekey",
    capabilities: isStripe ? STRIPE_CAPABILITIES : RAZORPAY_CAPABILITIES,
    createOrder: (input) => {
      calls.createOrder += 1;
      if (behaviour.createOrder === "timeout") return Promise.reject(uncertain());
      if (behaviour.createOrder === "reject") {
        return Promise.reject(rejected("Authentication failed"));
      }
      const id = nextId(isStripe ? "pi" : "order");
      const order: ProviderOrder = {
        id,
        amountPaise: input.amountPaise,
        currency: input.currency,
        status: "CREATED",
        clientSecret: isStripe ? `${id}_secret_fake` : null,
      };
      orders.set(order.id, order);
      return Promise.resolve({ ...order });
    },
    fetchOrder: (orderId) => {
      readable();
      return Promise.resolve(orderOrFail(orderId));
    },
    cancelOrder: (orderId) => {
      calls.cancel += 1;
      readable();
      if (!isStripe) return Promise.resolve(false);
      const order = orders.get(orderId);
      if (order) order.status = "CANCELLED";
      return Promise.resolve(true);
    },
    fetchPayment: (id) => {
      readable();
      const payment = payments.get(id);
      return payment
        ? Promise.resolve({ ...payment })
        : Promise.reject(rejected("no such payment"));
    },
    fetchOrderPayments: (orderId) => {
      readable();
      return Promise.resolve(
        [...payments.values()].filter((p) => p.orderId === orderId).map((p) => ({ ...p })),
      );
    },
    capturePayment: (id, amountPaise, currency) => {
      calls.capture += 1;
      const payment = payments.get(id);
      if (behaviour.capture === "timeout") return Promise.reject(uncertain());
      if (behaviour.capture === "reject") return Promise.reject(rejected("Capture refused"));
      if (!payment || payment.status !== "AUTHORIZED") {
        return Promise.reject(rejected("This payment has already been captured"));
      }
      if (payment.amountPaise !== amountPaise || payment.currency !== currency) {
        return Promise.reject(rejected("Capture amount must match"));
      }
      payment.status = "CAPTURED";
      if (behaviour.capture === "lost-reply") return Promise.reject(uncertain());
      return Promise.resolve({ ...payment });
    },
    // stripe has no browser signature
    verifyPayment: ({ orderId, paymentId, signature }) =>
      Promise.resolve(!isStripe && signature === razorpaySignature(orderId, paymentId, secret)),
    createRefund: (input) => {
      calls.refund += 1;
      if (behaviour.refund === "timeout") return Promise.reject(uncertain());
      if (behaviour.refund === "reject") return Promise.reject(rejected("Refund not allowed"));
      const payment = payments.get(input.paymentId);
      if (!payment || (payment.status !== "CAPTURED" && payment.status !== "REFUNDED")) {
        return Promise.reject(rejected("Payment is not captured"));
      }
      const already = [...refunds.values()]
        .filter((r) => r.paymentId === input.paymentId && r.status !== "FAILED")
        .reduce((sum, r) => sum + r.amountPaise, 0);
      if (already + input.amountPaise > payment.amountPaise) {
        return Promise.reject(rejected("The refund amount is more than what is left"));
      }
      const refund: ProviderRefund = {
        id: nextId(isStripe ? "re" : "rfnd"),
        paymentId: input.paymentId,
        amountPaise: input.amountPaise,
        status: behaviour.refundStatus,
        receipt: input.receipt,
      };
      refunds.set(refund.id, refund);
      markRefunded(input.paymentId);
      if (behaviour.refund === "lost-reply") return Promise.reject(uncertain());
      return Promise.resolve({ ...refund });
    },
    fetchRefund: (refundId) => {
      readable();
      const refund = refunds.get(refundId);
      return refund ? Promise.resolve({ ...refund }) : Promise.reject(rejected("no such refund"));
    },
    fetchPaymentRefunds: (paymentId) => {
      readable();
      return Promise.resolve(
        [...refunds.values()].filter((r) => r.paymentId === paymentId).map((r) => ({ ...r })),
      );
    },
    // the real parsers, so tests exercise the real signature checks
    parseWebhook: (input) =>
      isStripe
        ? parseStripeWebhook(input, FAKE_WEBHOOK_SECRETS.STRIPE)
        : parseRazorpayWebhook(input, FAKE_WEBHOOK_SECRETS.RAZORPAY),
  };

  // like razorpay: a payment shows "refunded" once every paisa went back.
  // (used by the provider above only when called, so defining it here is fine)
  const markRefunded = (paymentId: string) => {
    const payment = payments.get(paymentId);
    if (!payment) return;
    const done = [...refunds.values()]
      .filter((r) => r.paymentId === paymentId && r.status === "PROCESSED")
      .reduce((sum, r) => sum + r.amountPaise, 0);
    if (done >= payment.amountPaise) payment.status = "REFUNDED";
  };

  // the provider finishes (or fails) a pending refund
  const settleRefund = (refundId: string, status: ProviderRefund["status"]) => {
    const refund = refunds.get(refundId);
    if (!refund) throw new Error(`unknown refund ${refundId}`);
    refund.status = status;
    markRefunded(refund.paymentId);
    return { ...refund };
  };

  // a signed webhook as this provider would send it: { body, headers }
  const webhook = (
    type: string,
    ids: { orderId?: string; paymentId?: string; refundId?: string; receipt?: string },
    options: { eventId?: string; at?: Date; secret?: string } = {},
  ) => {
    const at = options.at ?? new Date();
    const seconds = Math.floor(at.getTime() / 1000);
    const eventId = options.eventId ?? (isStripe ? `evt_${randomUUID()}` : randomUUID());
    if (isStripe) {
      const object = type.startsWith("refund.")
        ? {
            id: ids.refundId,
            object: "refund",
            charge: ids.paymentId,
            metadata: { receipt: ids.receipt },
          }
        : type.startsWith("payment_intent.")
          ? { id: ids.orderId, object: "payment_intent" }
          : { id: ids.paymentId, object: "charge", payment_intent: ids.orderId };
      const body = JSON.stringify({ id: eventId, type, created: seconds, data: { object } });
      const signature = stripeWebhookSignature(
        options.secret ?? FAKE_WEBHOOK_SECRETS.STRIPE,
        seconds,
        Buffer.from(body),
      );
      return { body, headers: { "stripe-signature": `t=${String(seconds)},v1=${signature}` } };
    }
    const body = JSON.stringify({
      entity: "event",
      event: type,
      created_at: seconds,
      payload: {
        payment: { entity: { id: ids.paymentId, order_id: ids.orderId ?? null } },
        ...(ids.refundId
          ? {
              refund: {
                entity: { id: ids.refundId, payment_id: ids.paymentId, receipt: ids.receipt },
              },
            }
          : {}),
      },
    });
    const signature = createHmac("sha256", options.secret ?? FAKE_WEBHOOK_SECRETS.RAZORPAY)
      .update(body)
      .digest("hex");
    return {
      body,
      headers: { "x-razorpay-signature": signature, "x-razorpay-event-id": eventId },
    };
  };

  // the customer pays in the provider's window
  const pay = (
    orderId: string,
    options: { status?: ProviderPayment["status"]; amountPaise?: number } = {},
  ) => {
    const order = orders.get(orderId);
    if (!order) throw new Error(`unknown order ${orderId}`);
    if (order.status === "CANCELLED") throw new Error(`order ${orderId} is cancelled`);
    const status = options.status ?? "AUTHORIZED";
    const payment: ProviderPayment = {
      id: nextId(isStripe ? "ch" : "pay"),
      orderId,
      amountPaise: options.amountPaise ?? order.amountPaise,
      currency: order.currency,
      status,
      method: "card",
      errorCode: status === "FAILED" ? "BAD_REQUEST_ERROR" : null,
      errorDescription: status === "FAILED" ? "Card declined by the bank" : null,
      createdAt: new Date(),
    };
    payments.set(payment.id, payment);
    return {
      providerOrderId: orderId,
      providerPaymentId: payment.id,
      signature: razorpaySignature(orderId, payment.id, secret),
    };
  };

  return { provider, behaviour, calls, pay, payments, orders, refunds, settleRefund, webhook };
};
