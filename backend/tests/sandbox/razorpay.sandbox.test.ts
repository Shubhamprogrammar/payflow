import { describe, expect, it } from "vitest";
import { isProviderError } from "../../src/services/providers/payment-provider.js";
import { createRazorpayProvider } from "../../src/services/providers/razorpay.provider.js";

// talks to the real razorpay api in TEST mode. skipped unless test keys are given:
//   RAZORPAY_TEST_KEY_ID=rzp_test_... RAZORPAY_TEST_KEY_SECRET=... npm run test:sandbox
// it never moves money: it creates an order (test orders cost nothing) and reads it back.
const keyId = process.env.RAZORPAY_TEST_KEY_ID ?? "";
const keySecret = process.env.RAZORPAY_TEST_KEY_SECRET ?? "";

describe.skipIf(!keyId.startsWith("rzp_test_") || !keySecret)("razorpay sandbox", () => {
  const provider = createRazorpayProvider({ keyId, keySecret, timeoutMs: 15_000 });

  it("creates a manual-capture order and lists its (zero) payments", async () => {
    const order = await provider.createOrder({
      amountPaise: 10_000,
      currency: "INR",
      receipt: `sandbox-${Date.now().toString(36)}`,
      notes: { purpose: "payflow sandbox test" },
      captureWithinMinutes: 30,
      idempotencyKey: "test-key-1",
    });
    expect(order.id).toMatch(/^order_/);
    expect(order).toMatchObject({ amountPaise: 10_000, currency: "INR", status: "CREATED" });
    expect(await provider.fetchOrderPayments(order.id)).toEqual([]);
  });

  it("reports an unknown payment as REJECTED, not as a timeout", async () => {
    const error: unknown = await provider
      .fetchPayment("pay_doesnotexist000")
      .catch((e: unknown) => e);
    expect(isProviderError(error) && error.kind).toBe("REJECTED");
  });

  it("rejects wrong keys clearly", async () => {
    const wrong = createRazorpayProvider({ keyId, keySecret: "wrong-secret", timeoutMs: 15_000 });
    const error: unknown = await wrong
      .createOrder({
        amountPaise: 100,
        currency: "INR",
        receipt: "x",
        notes: {},
        captureWithinMinutes: 30,
        idempotencyKey: "test-key-1",
      })
      .catch((e: unknown) => e);
    expect(isProviderError(error) && error.kind).toBe("REJECTED");
  });
});
