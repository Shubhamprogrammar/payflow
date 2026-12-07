import { describe, expect, it } from "vitest";
import { hasPermission, PAYMENT_STATUSES } from "../../src/config/constants.js";
import { isProviderError } from "../../src/services/providers/payment-provider.js";
import {
  createRazorpayProvider,
  razorpaySignature,
} from "../../src/services/providers/razorpay.provider.js";
import { canTransition, statusesThatCanBecome } from "../../src/utils/payment-state.js";
import { testConfig } from "../helpers/test-app.js";

describe("payment state machine", () => {
  it("only fulfils from a captured payment and never leaves a final state", () => {
    expect(canTransition("PENDING", "AUTHORIZED")).toBe(true);
    expect(canTransition("AUTHORIZED", "CAPTURED")).toBe(true);
    expect(canTransition("FAILED", "PENDING")).toBe(true);
    expect(canTransition("CAPTURED", "REFUNDED")).toBe(true);

    expect(canTransition("CREATED", "CAPTURED")).toBe(false);
    expect(canTransition("CAPTURED", "FAILED")).toBe(false);
    expect(canTransition("CAPTURED", "CANCELLED")).toBe(false);
    // an authorised payment is being captured: it cannot just be cancelled
    expect(canTransition("AUTHORIZED", "CANCELLED")).toBe(false);
    for (const to of PAYMENT_STATUSES) {
      expect(canTransition("CANCELLED", to)).toBe(false);
      expect(canTransition("REFUNDED", to)).toBe(false);
    }
  });

  it("lists where a status can come from (used as the update filter)", () => {
    expect(statusesThatCanBecome("CAPTURED").sort()).toEqual(["AUTHORIZED", "FAILED", "PENDING"]);
    expect(statusesThatCanBecome("PENDING").sort()).toEqual(["CREATED", "FAILED"]);
  });
});

describe("payment config and permissions", () => {
  it("needs both razorpay keys, and requires them in production", () => {
    expect(testConfig().payments).toEqual({
      razorpay: undefined,
      stripe: undefined,
      providerTimeoutMs: 10_000,
      health: { failureThreshold: 5, cooldownSeconds: 60 },
      webhookSecrets: { razorpay: undefined, stripe: undefined },
    });
    expect(
      testConfig({ RAZORPAY_KEY_ID: "rzp_test_abc123", RAZORPAY_KEY_SECRET: "secret-123" }).payments
        .razorpay,
    ).toEqual({ keyId: "rzp_test_abc123", keySecret: "secret-123" });
    expect(() => testConfig({ RAZORPAY_KEY_ID: "rzp_test_abc123" })).toThrow(/RAZORPAY_/);
    expect(() =>
      testConfig({ RAZORPAY_KEY_ID: "pk_live_nope", RAZORPAY_KEY_SECRET: "secret-123" }),
    ).toThrow(/RAZORPAY_KEY_ID/);
  });

  it("lets customers pay and admins inspect payments", () => {
    expect(hasPermission("CUSTOMER", "checkout:use")).toBe(true);
    expect(hasPermission("CUSTOMER", "payments:read-all")).toBe(false);
    expect(hasPermission("SELLER", "payments:reconcile")).toBe(false);
    expect(hasPermission("ADMIN", "payments:read-all")).toBe(true);
    expect(hasPermission("ADMIN", "payments:reconcile")).toBe(true);
  });
});

describe("razorpay adapter", () => {
  interface Call {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: unknown;
  }
  // a fake fetch that records the request and answers with `reply`
  const setup = (reply: () => Promise<Response>) => {
    const calls: Call[] = [];
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        headers: init.headers as Record<string, string>,
        body: init.body ? JSON.parse(init.body as string) : undefined,
      });
      return reply();
    }) as typeof fetch;
    const provider = createRazorpayProvider({
      keyId: "rzp_test_key",
      keySecret: "test_secret",
      timeoutMs: 1_000,
      fetchImpl,
      baseUrl: "https://razorpay.test/v1",
    });
    return { provider, calls };
  };
  const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  const paymentBody = {
    id: "pay_1",
    order_id: "order_1",
    amount: 240_000,
    currency: "INR",
    status: "authorized",
    method: "upi",
    error_code: null,
    error_description: null,
    created_at: 1_700_000_000,
  };

  it("creates orders with manual capture and basic auth", async () => {
    const { provider, calls } = setup(() =>
      json(200, { id: "order_1", amount: 240_000, currency: "INR", status: "created" }),
    );
    const order = await provider.createOrder({
      amountPaise: 240_000,
      currency: "INR",
      receipt: "pay-record-1",
      notes: { checkoutId: "c1" },
      captureWithinMinutes: 30,
      idempotencyKey: "test-key-1",
    });
    expect(order).toEqual({
      id: "order_1",
      amountPaise: 240_000,
      currency: "INR",
      status: "CREATED",
      // razorpay's browser checkout needs only the order id
      clientSecret: null,
    });
    expect(calls[0]?.url).toBe("https://razorpay.test/v1/orders");
    expect(calls[0]?.headers.authorization).toBe(
      `Basic ${Buffer.from("rzp_test_key:test_secret").toString("base64")}`,
    );
    expect(calls[0]?.body).toEqual({
      amount: 240_000,
      currency: "INR",
      receipt: "pay-record-1",
      notes: { checkoutId: "c1" },
      payment: {
        capture: "manual",
        capture_options: { manual_expiry_period: 30, refund_speed: "optimum" },
      },
    });
  });

  it("turns razorpay payments into our shape", async () => {
    const { provider, calls } = setup(() => json(200, { count: 1, items: [paymentBody] }));
    expect(await provider.fetchOrderPayments("order_1")).toEqual([
      {
        id: "pay_1",
        orderId: "order_1",
        amountPaise: 240_000,
        currency: "INR",
        status: "AUTHORIZED",
        method: "upi",
        errorCode: null,
        errorDescription: null,
        feePaise: null,
        createdAt: new Date(1_700_000_000_000),
      },
    ]);
    expect(calls[0]?.url).toBe("https://razorpay.test/v1/orders/order_1/payments");
  });

  it("captures with the amount and currency", async () => {
    const { provider, calls } = setup(() =>
      json(200, { ...paymentBody, status: "captured", fee: 5_664 }),
    );
    const captured = await provider.capturePayment("pay_1", 240_000, "INR");
    expect(captured).toMatchObject({ status: "CAPTURED", feePaise: 5_664 });
    expect(calls[0]).toMatchObject({
      url: "https://razorpay.test/v1/payments/pay_1/capture",
      method: "POST",
      body: { amount: 240_000, currency: "INR" },
    });
  });

  it("calls a clear 4xx REJECTED, and a timeout, 5xx or 429 UNCERTAIN", async () => {
    const expectKind = async (reply: () => Promise<Response>, kind: string) => {
      const error: unknown = await setup(reply)
        .provider.fetchPayment("pay_1")
        .catch((e: unknown) => e);
      expect(isProviderError(error) && error.kind).toBe(kind);
    };
    await expectKind(
      () => json(400, { error: { code: "BAD_REQUEST_ERROR", description: "already captured" } }),
      "REJECTED",
    );
    await expectKind(() => json(502, { error: { code: "SERVER_ERROR" } }), "UNCERTAIN");
    await expectKind(() => json(429, { error: { code: "TOO_MANY" } }), "UNCERTAIN");
    await expectKind(
      () => Promise.reject(new DOMException("timed out", "TimeoutError")),
      "UNCERTAIN",
    );
    await expectKind(() => Promise.resolve(new Response("<html>", { status: 400 })), "UNCERTAIN");
    // a status we do not know is never read as success
    await expectKind(() => json(200, { ...paymentBody, status: "mystery" }), "UNCERTAIN");
  });

  it("accepts only razorpay's own signature", async () => {
    const { provider } = setup(() => json(200, {}));
    const signature = razorpaySignature("order_1", "pay_1", "test_secret");
    expect(signature).toMatch(/^[a-f0-9]{64}$/);
    expect(
      await provider.verifyPayment({ orderId: "order_1", paymentId: "pay_1", signature }),
    ).toBe(true);
    expect(
      await provider.verifyPayment({ orderId: "order_1", paymentId: "pay_2", signature }),
    ).toBe(false);
    expect(
      await provider.verifyPayment({ orderId: "order_1", paymentId: "pay_1", signature: "abc" }),
    ).toBe(false);
    const otherKey = razorpaySignature("order_1", "pay_1", "other_secret");
    expect(
      await provider.verifyPayment({ orderId: "order_1", paymentId: "pay_1", signature: otherKey }),
    ).toBe(false);
  });

  it("creates and reads refunds", async () => {
    const { provider, calls } = setup(() =>
      json(200, {
        id: "rfnd_1",
        payment_id: "pay_1",
        amount: 1_000,
        status: "processed",
        receipt: "r1",
      }),
    );
    expect(
      await provider.createRefund({
        paymentId: "pay_1",
        amountPaise: 1_000,
        receipt: "r1",
        notes: {},
        idempotencyKey: "refund-1",
      }),
    ).toEqual({
      id: "rfnd_1",
      paymentId: "pay_1",
      amountPaise: 1_000,
      status: "PROCESSED",
      receipt: "r1",
    });
    expect(calls[0]?.url).toBe("https://razorpay.test/v1/payments/pay_1/refund");
    expect((await provider.fetchRefund("rfnd_1")).status).toBe("PROCESSED");
  });
});
