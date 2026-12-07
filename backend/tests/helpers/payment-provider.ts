import type { PaymentProviderName } from "../../src/config/constants.js";
import type {
  PaymentProvider,
  ProviderOrder,
  ProviderPayment,
} from "../../src/services/providers/payment-provider.js";
import { createProviderError } from "../../src/services/providers/payment-provider.js";
import {
  RAZORPAY_CAPABILITIES,
  razorpaySignature,
} from "../../src/services/providers/razorpay.provider.js";
import { STRIPE_CAPABILITIES } from "../../src/services/providers/stripe.provider.js";

// an in-memory razorpay or stripe: deterministic, and every failure mode can be
// switched on. `pay` plays the customer in the browser.
export const createFakeProvider = (name: PaymentProviderName = "RAZORPAY") => {
  const isStripe = name === "STRIPE";
  const secret = "fake_key_secret";
  const orders = new Map<string, ProviderOrder>();
  const payments = new Map<string, ProviderPayment>();
  const calls = { createOrder: 0, capture: 0, fetch: 0, cancel: 0 };
  const behaviour = {
    createOrder: "ok" as "ok" | "timeout" | "reject",
    // ok | timeout (nothing happened) | lost-reply (it worked, the answer got lost) | reject
    capture: "ok" as "ok" | "timeout" | "lost-reply" | "reject",
    // down = every read (and cancel) times out
    reads: "ok" as "ok" | "down",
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
    createRefund: () => Promise.reject(rejected("not yet")),
    fetchRefund: () => Promise.reject(rejected("not yet")),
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

  return { provider, behaviour, calls, pay, payments, orders };
};
