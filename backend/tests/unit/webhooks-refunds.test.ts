import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hasPermission } from "../../src/config/constants.js";
import { parseRazorpayWebhook } from "../../src/services/providers/razorpay.provider.js";
import {
  createStripeProvider,
  parseStripeWebhook,
  stripeWebhookSignature,
} from "../../src/services/providers/stripe.provider.js";
import { splitRefund } from "../../src/utils/refund-split.js";
import { testConfig } from "../helpers/test-app.js";

const headersOf =
  (headers: Record<string, string>) =>
  (name: string): string | undefined =>
    headers[name.toLowerCase()];

describe("razorpay webhooks", () => {
  const secret = "rzp_webhook_secret";
  const now = new Date("2026-12-07T10:00:00Z");
  const sign = (body: string, key = secret) => createHmac("sha256", key).update(body).digest("hex");
  const parse = (body: string, headers: Record<string, string>) =>
    parseRazorpayWebhook({ rawBody: Buffer.from(body), header: headersOf(headers), now }, secret);

  const captured = JSON.stringify({
    entity: "event",
    event: "payment.captured",
    created_at: 1_765_000_000,
    payload: { payment: { entity: { id: "pay_1", order_id: "order_1", amount: 500 } } },
  });

  it("accepts a correctly signed event and reads only the ids", () => {
    const result = parse(captured, {
      "x-razorpay-signature": sign(captured),
      "x-razorpay-event-id": "evt_1",
    });
    expect(result).toEqual({
      ok: true,
      event: {
        id: "evt_1",
        type: "payment.captured",
        occurredAt: new Date(1_765_000_000 * 1000),
        object: "PAYMENT",
        providerOrderId: "order_1",
        providerPaymentId: "pay_1",
        providerRefundId: null,
        refundReceipt: null,
      },
    });
  });

  it("refuses a wrong, missing or other-key signature, and a changed body", () => {
    expect(parse(captured, {})).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
    expect(parse(captured, { "x-razorpay-signature": sign(captured, "other") })).toEqual({
      ok: false,
      reason: "BAD_SIGNATURE",
    });
    // one byte changed after signing (e.g. a reformatted body)
    expect(
      parse(captured.replace("500", "501"), { "x-razorpay-signature": sign(captured) }),
    ).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
    expect(
      parseRazorpayWebhook(
        {
          rawBody: Buffer.from(captured),
          header: headersOf({ "x-razorpay-signature": sign(captured) }),
          now,
        },
        undefined,
      ),
    ).toEqual({ ok: false, reason: "NOT_CONFIGURED" });
    const notJson = "not json";
    expect(parse(notJson, { "x-razorpay-signature": sign(notJson) })).toEqual({
      ok: false,
      reason: "MALFORMED",
    });
  });

  it("maps refund events and falls back to a body hash for the event id", () => {
    const body = JSON.stringify({
      event: "refund.processed",
      payload: {
        refund: { entity: { id: "rfnd_1", payment_id: "pay_1", receipt: "abc" } },
        payment: { entity: { id: "pay_1", order_id: "order_1" } },
      },
    });
    const result = parse(body, { "x-razorpay-signature": sign(body) });
    if (!result.ok) throw new Error("expected ok");
    expect(result.event).toMatchObject({
      object: "REFUND",
      providerRefundId: "rfnd_1",
      providerPaymentId: "pay_1",
      refundReceipt: "abc",
      occurredAt: now,
    });
    expect(result.event.id).toMatch(/^sha256_[a-f0-9]{64}$/);

    const other = JSON.stringify({ event: "settlement.processed", payload: {} });
    const ignored = parse(other, { "x-razorpay-signature": sign(other) });
    expect(ignored.ok && ignored.event.object).toBe("OTHER");
  });
});

describe("stripe webhooks", () => {
  const secret = "whsec_test123";
  const now = new Date("2026-12-07T10:00:00Z");
  const seconds = Math.floor(now.getTime() / 1000);
  const event = (type: string, object: Record<string, unknown>) =>
    JSON.stringify({ id: "evt_1", type, created: seconds, data: { object } });
  const header = (body: string, at = seconds, key = secret) =>
    `t=${String(at)},v1=${stripeWebhookSignature(key, at, Buffer.from(body))}`;
  const parse = (body: string, signature: string) =>
    parseStripeWebhook(
      { rawBody: Buffer.from(body), header: headersOf({ "stripe-signature": signature }), now },
      secret,
    );

  it("checks t and v1 over 't.body' and maps charges, intents and refunds", () => {
    const charge = event("charge.captured", { id: "ch_1", payment_intent: "pi_1" });
    expect(parse(charge, header(charge))).toMatchObject({
      ok: true,
      event: { id: "evt_1", object: "PAYMENT", providerOrderId: "pi_1", providerPaymentId: "ch_1" },
    });
    const intent = event("payment_intent.payment_failed", { id: "pi_1" });
    expect(parse(intent, header(intent))).toMatchObject({
      ok: true,
      event: { object: "PAYMENT", providerOrderId: "pi_1", providerPaymentId: null },
    });
    const refund = event("refund.updated", {
      id: "re_1",
      charge: "ch_1",
      metadata: { receipt: "r1" },
    });
    expect(parse(refund, header(refund))).toMatchObject({
      ok: true,
      event: {
        object: "REFUND",
        providerRefundId: "re_1",
        providerPaymentId: "ch_1",
        refundReceipt: "r1",
      },
    });
    const refunded = event("charge.refunded", { id: "ch_1", payment_intent: "pi_1" });
    expect(parse(refunded, header(refunded))).toMatchObject({
      ok: true,
      event: { object: "REFUND", providerPaymentId: "ch_1", providerRefundId: null },
    });
    // a rotated secret: stripe sends one v1 per secret, any match is enough
    const two = `${header(charge)},v1=${"0".repeat(64)}`;
    expect(parse(charge, two).ok).toBe(true);
  });

  it("refuses old (replayed) events, bad signatures and missing headers", () => {
    const body = event("charge.succeeded", { id: "ch_1", payment_intent: "pi_1" });
    expect(parse(body, header(body, seconds - 301))).toEqual({
      ok: false,
      reason: "BAD_SIGNATURE",
    });
    expect(parse(body, header(body, seconds - 299)).ok).toBe(true);
    expect(parse(body, header(body, seconds, "whsec_other"))).toEqual({
      ok: false,
      reason: "BAD_SIGNATURE",
    });
    expect(parse(body, "")).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
    expect(parse(body, `t=${String(seconds)}`)).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
  });

  it("lists a charge's refunds with our receipt", async () => {
    const urls: string[] = [];
    const provider = createStripeProvider({
      secretKey: "sk_test_x",
      publishableKey: "pk_test_x",
      timeoutMs: 1_000,
      baseUrl: "https://stripe.test/v1",
      fetchImpl: ((url: string) => {
        urls.push(url);
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: [
                {
                  id: "re_1",
                  charge: "ch_1",
                  amount: 300,
                  status: "pending",
                  metadata: { receipt: "r1" },
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }) as typeof fetch,
    });
    expect(await provider.fetchPaymentRefunds("ch_1")).toEqual([
      { id: "re_1", paymentId: "ch_1", amountPaise: 300, status: "PENDING", receipt: "r1" },
    ]);
    expect(urls[0]).toBe("https://stripe.test/v1/refunds?charge=ch_1&limit=100");
  });
});

describe("refund split", () => {
  it("gives back the same share of commission and gst as the share refunded", () => {
    // order of 1000.00 with 100.00 commission and 152.54 gst, half refunded
    expect(
      splitRefund({ totalPaise: 100_000, commissionPaise: 10_000, taxPaise: 15_254 }, 0, 50_000),
    ).toEqual({
      commissionReversalPaise: 5_000,
      taxReversalPaise: 7_627,
      sellerAdjustmentPaise: 37_373,
    });
  });

  it("adds up to exactly the commission and gst however the order is refunded", () => {
    const order = { totalPaise: 99_999, commissionPaise: 12_347, taxPaise: 15_253 };
    for (const parts of [
      [33_333, 33_333, 33_333],
      [1, 2, 99_996],
      [99_999],
      [101, 202, 303, 99_393],
    ]) {
      let before = 0;
      let commission = 0;
      let tax = 0;
      let sellerSide = 0;
      for (const amount of parts) {
        const split = splitRefund(order, before, amount);
        expect(
          split.commissionReversalPaise + split.taxReversalPaise + split.sellerAdjustmentPaise,
        ).toBe(amount);
        expect(split.commissionReversalPaise).toBeGreaterThanOrEqual(0);
        expect(split.taxReversalPaise).toBeGreaterThanOrEqual(0);
        commission += split.commissionReversalPaise;
        tax += split.taxReversalPaise;
        sellerSide += split.sellerAdjustmentPaise;
        before += amount;
      }
      expect(commission).toBe(order.commissionPaise);
      expect(tax).toBe(order.taxPaise);
      expect(sellerSide).toBe(order.totalPaise - order.commissionPaise - order.taxPaise);
    }
  });

  it("stays exact for very large amounts", () => {
    const total = 9_000_000_000_000;
    const split = splitRefund(
      { totalPaise: total, commissionPaise: 900_000_000_000, taxPaise: 1_372_881_355_932 },
      0,
      total,
    );
    expect(split.commissionReversalPaise).toBe(900_000_000_000);
    expect(split.taxReversalPaise).toBe(1_372_881_355_932);
  });
});

describe("phase 7 config and permissions", () => {
  it("reads webhook secrets and the refund window", () => {
    const config = testConfig({
      RAZORPAY_WEBHOOK_SECRET: "rzp_hook_secret",
      STRIPE_WEBHOOK_SECRET: "whsec_abc123",
      REFUND_WINDOW_DAYS: "14",
    });
    expect(config.payments.webhookSecrets).toEqual({
      razorpay: "rzp_hook_secret",
      stripe: "whsec_abc123",
    });
    expect(config.refunds).toEqual({ windowDays: 14 });
    expect(testConfig().refunds).toEqual({ windowDays: 30 });
    expect(() => testConfig({ STRIPE_WEBHOOK_SECRET: "nope" })).toThrow(/STRIPE_WEBHOOK_SECRET/);
    expect(() => testConfig({ REFUND_WINDOW_DAYS: "0" })).toThrow(/REFUND_WINDOW_DAYS/);
  });

  it("lets customers ask, sellers and admins decide, admins manage", () => {
    expect(hasPermission("CUSTOMER", "refunds:request")).toBe(true);
    expect(hasPermission("CUSTOMER", "refunds:review")).toBe(false);
    expect(hasPermission("SELLER", "refunds:review")).toBe(true);
    expect(hasPermission("SELLER", "refunds:manage")).toBe(false);
    expect(hasPermission("ADMIN", "refunds:manage")).toBe(true);
    expect(hasPermission("ADMIN", "refunds:request")).toBe(false);
    expect(hasPermission("ADMIN", "webhooks:manage")).toBe(true);
    expect(hasPermission("SELLER", "webhooks:manage")).toBe(false);
  });
});
