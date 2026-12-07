import { describe, expect, it } from "vitest";
import { hasPermission } from "../../src/config/constants.js";
import { hashRequest, stableStringify } from "../../src/services/idempotency.service.js";
import { withHealthTracking } from "../../src/services/payment-provider.service.js";
import {
  createProviderError,
  isProviderError,
} from "../../src/services/providers/payment-provider.js";
import {
  createStripeProvider,
  STRIPE_API_VERSION,
  toForm,
} from "../../src/services/providers/stripe.provider.js";
import { routePayment, type RoutingCandidate } from "../../src/utils/payment-routing.js";
import { createFakeProvider } from "../helpers/payment-provider.js";
import { testConfig } from "../helpers/test-app.js";

describe("gateway routing", () => {
  const razorpay: RoutingCandidate = {
    name: "RAZORPAY",
    configured: true,
    enabled: true,
    priority: 10,
    currencies: ["INR"],
    countries: [],
    methods: ["CARD", "UPI", "NETBANKING", "WALLET"],
    healthy: true,
  };
  const stripe: RoutingCandidate = {
    name: "STRIPE",
    configured: true,
    enabled: true,
    priority: 20,
    currencies: ["USD", "INR"],
    countries: [],
    methods: ["CARD"],
    healthy: true,
  };
  const inr = { currency: "INR", country: "IN", method: null };

  it("picks the highest-priority provider that can take the payment", () => {
    expect(routePayment([stripe, razorpay], inr)).toEqual({
      chosen: "RAZORPAY",
      eligible: ["RAZORPAY", "STRIPE"],
      skipped: [],
    });
    expect(routePayment([razorpay, stripe], { ...inr, currency: "USD" }).chosen).toBe("STRIPE");
    expect(routePayment([razorpay, stripe], { ...inr, method: "UPI" }).chosen).toBe("RAZORPAY");
    // a tie is broken by name, never by database order
    expect(routePayment([{ ...stripe, priority: 10 }, razorpay], inr).chosen).toBe("RAZORPAY");
  });

  it("skips providers that are down, off, missing keys, excluded or outside their countries", () => {
    expect(routePayment([{ ...razorpay, healthy: false }, stripe], inr).chosen).toBe("STRIPE");
    expect(routePayment([{ ...razorpay, enabled: false }, stripe], inr).chosen).toBe("STRIPE");
    expect(routePayment([razorpay, stripe], { ...inr, exclude: ["RAZORPAY"] }).chosen).toBe(
      "STRIPE",
    );
    const result = routePayment(
      [
        { ...razorpay, configured: false },
        { ...stripe, countries: ["US"] },
      ],
      inr,
    );
    expect(result).toEqual({
      chosen: null,
      eligible: [],
      skipped: [
        { name: "RAZORPAY", reason: "NOT_CONFIGURED" },
        { name: "STRIPE", reason: "COUNTRY" },
      ],
    });
    // a country list needs a known country
    expect(routePayment([{ ...stripe, countries: ["US"] }], { ...inr, country: null }).chosen).toBe(
      null,
    );
    expect(routePayment([stripe], { ...inr, method: "UPI" }).skipped).toEqual([
      { name: "STRIPE", reason: "METHOD" },
    ]);
  });
});

describe("idempotency hashing", () => {
  it("gives the same hash whatever the key order, and a new one for any change", () => {
    expect(stableStringify({ b: 1, a: { d: [1, 2], c: null } })).toBe(
      '{"a":{"c":null,"d":[1,2]},"b":1}',
    );
    expect(hashRequest({ a: 1, b: 2 })).toBe(hashRequest({ b: 2, a: 1 }));
    expect(hashRequest({ a: 1, b: 2 })).not.toBe(hashRequest({ a: 1, b: 3 }));
    expect(hashRequest({ a: [1, 2] })).not.toBe(hashRequest({ a: [2, 1] }));
  });
});

describe("provider health tracking", () => {
  it("counts only 'no answer' as unhealthy; a clear no means the provider is up", async () => {
    const fake = createFakeProvider();
    const seen: unknown[] = [];
    const tracked = withHealthTracking(fake.provider, (error) => {
      seen.push(error);
      return Promise.resolve();
    });

    await tracked.createOrder({
      amountPaise: 100,
      currency: "INR",
      receipt: "r",
      notes: {},
      captureWithinMinutes: 30,
      idempotencyKey: "k",
    });
    fake.behaviour.reads = "down";
    await expect(tracked.fetchOrderPayments("order_x")).rejects.toThrow();
    fake.behaviour.reads = "ok";
    await expect(tracked.fetchPayment("pay_missing")).rejects.toThrow();

    expect(seen[0]).toBeNull();
    expect(isProviderError(seen[1]) && seen[1].kind).toBe("UNCERTAIN");
    expect(isProviderError(seen[2]) && seen[2].kind).toBe("REJECTED");
    // the local signature check is not a provider call
    expect(tracked.verifyPayment).toBe(fake.provider.verifyPayment);
  });
});

describe("stripe and orchestration config", () => {
  it("needs both stripe keys of the same mode", () => {
    const keys = { STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_PUBLISHABLE_KEY: "pk_test_abc" };
    expect(testConfig(keys).payments.stripe).toEqual({
      secretKey: "sk_test_abc",
      publishableKey: "pk_test_abc",
    });
    expect(() => testConfig({ STRIPE_SECRET_KEY: "sk_test_abc" })).toThrow(/STRIPE_/);
    expect(() => testConfig({ ...keys, STRIPE_PUBLISHABLE_KEY: "pk_live_abc" })).toThrow(
      /both be test or both live/,
    );
    expect(() => testConfig({ ...keys, STRIPE_SECRET_KEY: "pk_test_abc" })).toThrow(
      /STRIPE_SECRET_KEY/,
    );
    expect(testConfig().payments.health).toEqual({ failureThreshold: 5, cooldownSeconds: 60 });
    expect(testConfig().idempotency).toEqual({ ttlHours: 24 });
  });

  it("lets only admins manage providers", () => {
    expect(hasPermission("ADMIN", "payment-providers:manage")).toBe(true);
    expect(hasPermission("SELLER", "payment-providers:manage")).toBe(false);
    expect(hasPermission("CUSTOMER", "payment-providers:manage")).toBe(false);
  });
});

describe("stripe adapter", () => {
  interface Call {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string | undefined;
  }
  // answers each request with the next reply in the list
  const setup = (...replies: (() => Promise<Response>)[]) => {
    const calls: Call[] = [];
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        headers: init.headers as Record<string, string>,
        body: init.body as string | undefined,
      });
      const reply = replies[calls.length - 1] ?? replies[replies.length - 1];
      if (!reply) throw new Error("no reply");
      return reply();
    }) as typeof fetch;
    const provider = createStripeProvider({
      secretKey: "sk_test_secret",
      publishableKey: "pk_test_public",
      timeoutMs: 1_000,
      fetchImpl,
      baseUrl: "https://stripe.test/v1",
    });
    return { provider, calls };
  };
  const json = (status: number, body: unknown) => () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  const intent = {
    id: "pi_1",
    amount: 5_000,
    currency: "usd",
    status: "requires_payment_method",
    client_secret: "pi_1_secret_abc",
  };
  const charge = {
    id: "ch_1",
    payment_intent: "pi_1",
    amount: 5_000,
    currency: "usd",
    status: "succeeded",
    captured: false,
    refunded: false,
    failure_code: null,
    failure_message: null,
    payment_method_details: { type: "card" },
    created: 1_700_000_000,
  };

  it("encodes nested form fields like stripe expects", () => {
    expect(toForm({ a: 1, metadata: { checkoutId: "c 1" }, skip: undefined })).toEqual([
      "a=1",
      "metadata%5BcheckoutId%5D=c%201",
    ]);
  });

  it("creates manual-capture PaymentIntents with an idempotency key and pinned version", async () => {
    const { provider, calls } = setup(json(200, intent));
    const order = await provider.createOrder({
      amountPaise: 5_000,
      currency: "USD",
      receipt: "pay-1",
      notes: { checkoutId: "c1" },
      captureWithinMinutes: 30,
      idempotencyKey: "order-pay-1-123",
    });
    expect(order).toEqual({
      id: "pi_1",
      amountPaise: 5_000,
      currency: "USD",
      status: "CREATED",
      clientSecret: "pi_1_secret_abc",
    });
    const call = calls[0];
    expect(call?.url).toBe("https://stripe.test/v1/payment_intents");
    expect(call?.headers).toMatchObject({
      authorization: "Bearer sk_test_secret",
      "stripe-version": STRIPE_API_VERSION,
      "idempotency-key": "order-pay-1-123",
      "content-type": "application/x-www-form-urlencoded",
    });
    const form = new URLSearchParams(call?.body);
    expect(Object.fromEntries(form)).toEqual({
      amount: "5000",
      currency: "usd",
      capture_method: "manual",
      "automatic_payment_methods[enabled]": "true",
      description: "PayFlow pay-1",
      "metadata[checkoutId]": "c1",
      "metadata[receipt]": "pay-1",
    });
  });

  it("maps charges to tries: authorised, captured, failed, pending, refunded", async () => {
    const { provider, calls } = setup(
      json(200, {
        data: [
          charge,
          // the fee is used only when it is in the charge's currency
          {
            ...charge,
            id: "ch_2",
            captured: true,
            balance_transaction: { fee: 320, currency: "usd" },
          },
          {
            ...charge,
            id: "ch_3",
            status: "failed",
            failure_code: "card_declined",
            failure_message: "Declined",
          },
          { ...charge, id: "ch_4", status: "pending" },
          {
            ...charge,
            id: "ch_5",
            refunded: true,
            balance_transaction: { fee: 9, currency: "inr" },
          },
        ],
      }),
    );
    const tries = await provider.fetchOrderPayments("pi_1");
    expect(tries.map((t) => t.status)).toEqual([
      "AUTHORIZED",
      "CAPTURED",
      "FAILED",
      "CREATED",
      "REFUNDED",
    ]);
    expect(tries[0]).toMatchObject({ orderId: "pi_1", currency: "USD", method: "card" });
    expect(tries[2]).toMatchObject({ errorCode: "card_declined", errorDescription: "Declined" });
    expect(tries.map((t) => t.feePaise)).toEqual([null, 320, null, null, null]);
    expect(calls[0]?.url).toBe(
      "https://stripe.test/v1/charges?payment_intent=pi_1&limit=100&expand%5B%5D=data.balance_transaction",
    );
  });

  it("captures the charge's PaymentIntent once, with the amount", async () => {
    const { provider, calls } = setup(
      json(200, charge),
      json(200, { ...intent, status: "succeeded" }),
      json(200, { ...charge, captured: true }),
    );
    expect((await provider.capturePayment("ch_1", 5_000, "USD")).status).toBe("CAPTURED");
    expect(calls[1]?.url).toBe("https://stripe.test/v1/payment_intents/pi_1/capture");
    expect(calls[1]?.body).toBe("amount_to_capture=5000");
    expect(calls[1]?.headers["idempotency-key"]).toBe("capture-ch_1");
  });

  it("treats an already-cancelled intent as cancelled", async () => {
    const { provider } = setup(
      json(400, {
        error: { code: "payment_intent_unexpected_state", message: "already canceled" },
      }),
      json(200, { ...intent, status: "canceled" }),
    );
    expect(await provider.cancelOrder("pi_1")).toBe(true);
  });

  it("has no browser signature to trust", async () => {
    const { provider } = setup(json(200, {}));
    expect(
      await provider.verifyPayment({
        orderId: "pi_1",
        paymentId: "ch_1",
        signature: "a".repeat(64),
      }),
    ).toBe(false);
  });

  it("calls a decline REJECTED, and 5xx, 429, 409 or a timeout UNCERTAIN", async () => {
    const kindOf = async (reply: () => Promise<Response>) => {
      const error: unknown = await setup(reply)
        .provider.fetchPayment("ch_1")
        .catch((e: unknown) => e);
      return isProviderError(error) ? error.kind : null;
    };
    expect(await kindOf(json(402, { error: { code: "card_declined", message: "no" } }))).toBe(
      "REJECTED",
    );
    expect(await kindOf(json(404, { error: { code: "resource_missing" } }))).toBe("REJECTED");
    expect(await kindOf(json(500, { error: { code: "api_error" } }))).toBe("UNCERTAIN");
    expect(await kindOf(json(429, { error: { code: "rate_limit" } }))).toBe("UNCERTAIN");
    expect(await kindOf(json(409, { error: { code: "idempotency_key_in_use" } }))).toBe(
      "UNCERTAIN",
    );
    expect(
      await kindOf(() => Promise.reject(createProviderError("STRIPE", "UNCERTAIN", "x"))),
    ).toBe("UNCERTAIN");
    expect(await kindOf(json(200, { ...charge, status: "mystery" }))).toBe("UNCERTAIN");
  });
});
