"use client";

import type { PaymentMethod, StartPaymentResponse, VerifyPaymentRequest } from "@/types/api";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Countdown } from "@/components/checkout/countdown";
import { openRazorpay } from "@/components/checkout/providers";
import { StoreReceipt, TotalsLines } from "@/components/checkout/receipt";
import { StripeForm } from "@/components/checkout/stripe-form";
import { useRequireAuth } from "@/components/layout/dashboard-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, ErrorState, Loading } from "@/components/ui/states";
import { errorMessage, isApiClientError } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/http";
import { checkoutApi, paymentApi } from "@/services/shop";

const METHODS: { value: PaymentMethod | ""; label: string; glyph: string }[] = [
  { value: "", label: "Any", glyph: "✺" },
  { value: "UPI", label: "UPI", glyph: "⇄" },
  { value: "CARD", label: "Card", glyph: "▭" },
  { value: "NETBANKING", label: "Netbanking", glyph: "⌂" },
  { value: "WALLET", label: "Wallet", glyph: "◫" },
];

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "starting" }
  | { readonly kind: "provider" }
  | { readonly kind: "verifying" }
  | { readonly kind: "confirming" }
  | { readonly kind: "failed"; readonly message: string };

const MAX_POLLS = 20;

export default function PayPage() {
  const state = useRequireAuth();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [method, setMethod] = useState<PaymentMethod | "">("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [session, setSession] = useState<StartPaymentResponse | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // one key per method: pressing pay again replays the same provider order
  const startKeys = useRef(new Map<string, string>());
  const switchKey = useRef<string | null>(null);
  const polls = useRef(0);

  const checkout = useQuery({
    queryKey: ["checkout", id],
    queryFn: () => checkoutApi.get(id),
    enabled: state.status === "signed-in",
    refetchInterval: phase.kind === "confirming" ? 3000 : false,
  });

  const status = checkout.data?.status;
  const paymentId = session?.payment.id ?? checkout.data?.paymentId ?? null;

  // paid: off to the receipt
  useEffect(() => {
    if (status === "PAID") router.replace(`/checkout/${id}/done`);
  }, [status, id, router]);

  // while confirming, nudge the server to ask the provider again
  useEffect(() => {
    if (phase.kind !== "confirming" || !paymentId) return;
    polls.current = 0;
    const timer = setInterval(() => {
      polls.current += 1;
      if (polls.current > MAX_POLLS) {
        clearInterval(timer);
        setPhase({
          kind: "failed",
          message:
            "We have not heard back from the provider yet. If money left your account it will be confirmed or refunded automatically.",
        });
        return;
      }
      paymentApi.reconcile(paymentId).catch(() => undefined);
    }, 4000);
    return () => clearInterval(timer);
  }, [phase.kind, paymentId]);

  // back from a stripe redirect (3-d secure): the server asks stripe what happened
  const returnedFromStripe = useRef(false);
  const { refetch } = checkout;
  useEffect(() => {
    const intent = new URLSearchParams(window.location.search).get("payment_intent");
    if (!intent || !paymentId || returnedFromStripe.current) return;
    returnedFromStripe.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    paymentApi
      .verify(paymentId, { providerOrderId: intent })
      .catch(() => undefined)
      .finally(() => {
        void refetch();
        setPhase({ kind: "confirming" });
      });
  }, [paymentId, refetch]);

  if (state.status !== "signed-in" || checkout.isPending) return <Loading />;
  if (checkout.error || !checkout.data) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-14">
        <ErrorState error={checkout.error} />
      </div>
    );
  }

  const data = checkout.data;
  const amountLabel = formatMoney(data.totals.totalPaise, data.currency);

  if (data.status === "EXPIRED" || data.status === "CANCELLED") {
    return (
      <div className="mx-auto max-w-xl px-6 py-20">
        <EmptyState
          title={
            data.status === "EXPIRED"
              ? "This checkout ran out of time"
              : "This checkout was cancelled"
          }
          action={
            <ButtonLink href="/cart" tone="marigold">
              Back to the basket
            </ButtonLink>
          }
        >
          Nothing was charged. Your basket still has the items.
        </EmptyState>
      </div>
    );
  }

  const verify = async (paymentIdToVerify: string, body: VerifyPaymentRequest) => {
    setPhase({ kind: "verifying" });
    try {
      const payment = await paymentApi.verify(paymentIdToVerify, body);
      if (payment.status === "CAPTURED") {
        await checkout.refetch();
        setPhase({ kind: "confirming" });
      } else if (payment.status === "AUTHORIZED" || payment.status === "PENDING") {
        setPhase({ kind: "confirming" });
      } else {
        setPhase({
          kind: "failed",
          message: payment.lastError?.description ?? "The payment did not go through",
        });
      }
    } catch (error) {
      // no answer is not a failure: keep asking the server
      if (isApiClientError(error) && (error.status >= 500 || error.status === 0)) {
        setPhase({ kind: "confirming" });
      } else {
        setPhase({ kind: "failed", message: errorMessage(error) });
      }
    }
  };

  const openProvider = async (started: StartPaymentResponse) => {
    const pc = started.providerCheckout;
    if (pc.provider === "RAZORPAY") {
      setPhase({ kind: "provider" });
      const outcome = await openRazorpay({
        key: pc.key,
        orderId: pc.orderId,
        amountPaise: pc.amountPaise,
        currency: pc.currency,
        timeoutSeconds: pc.timeoutSeconds,
      });
      if (outcome.kind === "paid") {
        await verify(started.payment.id, {
          providerOrderId: outcome.response.razorpay_order_id,
          providerPaymentId: outcome.response.razorpay_payment_id,
          signature: outcome.response.razorpay_signature,
        });
      } else if (outcome.kind === "failed") {
        setPhase({ kind: "failed", message: outcome.message });
      } else {
        setPhase({ kind: "idle" });
      }
    } else {
      // stripe: the form below takes over
      setPhase({ kind: "provider" });
    }
  };

  const start = async () => {
    const methodKey = method || "ANY";
    let key = startKeys.current.get(methodKey);
    if (!key) {
      key = newIdempotencyKey();
      startKeys.current.set(methodKey, key);
    }
    setPhase({ kind: "starting" });
    try {
      const started = await paymentApi.start({ checkoutId: id, method: method || undefined }, key);
      setSession(started);
      await openProvider(started);
    } catch (error) {
      // a final refusal gets a fresh key next time; no answer keeps the key for a safe retry
      if (
        isApiClientError(error) &&
        error.status < 500 &&
        error.status !== 409 &&
        error.status !== 0
      ) {
        startKeys.current.delete(methodKey);
      }
      setPhase({ kind: "failed", message: errorMessage(error) });
    }
  };

  const switchProvider = async () => {
    if (!paymentId) return;
    switchKey.current ??= newIdempotencyKey();
    setPhase({ kind: "starting" });
    try {
      const started = await paymentApi.switchProvider(
        paymentId,
        { method: method || undefined },
        switchKey.current,
      );
      switchKey.current = null;
      startKeys.current.clear();
      setSession(started);
      await openProvider(started);
    } catch (error) {
      if (isApiClientError(error) && error.status < 500 && error.status !== 0)
        switchKey.current = null;
      setPhase({ kind: "failed", message: errorMessage(error) });
    }
  };

  // give the held stock and slots back. the server refuses while a payment is being confirmed.
  const cancelCheckout = async () => {
    setCancelling(true);
    try {
      await checkoutApi.cancel(id);
      await checkout.refetch();
    } catch (error) {
      setPhase({ kind: "failed", message: errorMessage(error) });
    } finally {
      setCancelling(false);
    }
  };

  const busy = phase.kind === "starting" || phase.kind === "verifying";
  const showStripe =
    phase.kind === "provider" &&
    session?.providerCheckout.provider === "STRIPE" &&
    session.providerCheckout.clientSecret;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <PageHeader kicker="Step 2 of 2" title="Settle up">
        Held for you for{" "}
        <Countdown until={data.expiresAt} className="bg-marigold border-ink border-2 px-1.5" /> .
        After that the stock and times go back on the shelf.
      </PageHeader>

      <div className="grid gap-8 lg:grid-cols-[1fr_400px]">
        <div className="grid h-fit gap-6 sm:grid-cols-2">
          {data.orders.map((order, index) => (
            <StoreReceipt
              key={order.id}
              storeName={order.storeName}
              items={order.items}
              totals={order.totals}
              coupon={order.coupon}
              currency={order.currency}
              className={index % 2 ? "rotate-1" : "-rotate-1"}
              footer={
                <p className="text-ink-faint mt-3 text-center font-mono text-[10px] tracking-wider">
                  {order.orderNumber}
                </p>
              }
            />
          ))}
        </div>

        <aside className="bg-card border-ink shadow-print-lg h-fit space-y-5 rounded-[3px] border-2 p-6 lg:sticky lg:top-24">
          <div className="flex items-center justify-between gap-3">
            <p className="font-display text-2xl font-black">Pay</p>
            {session && (
              <Stamp status={session.payment.status} label={session.providerCheckout.provider} />
            )}
          </div>
          <TotalsLines totals={data.totals} currency={data.currency} big />

          {phase.kind !== "provider" && phase.kind !== "confirming" && (
            <fieldset>
              <legend className="mb-2 font-mono text-[11px] font-bold tracking-widest uppercase">
                How would you like to pay?
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {METHODS.map((m) => (
                  <button
                    key={m.label}
                    type="button"
                    aria-pressed={method === m.value}
                    onClick={() => setMethod(m.value)}
                    className={cn(
                      "border-ink flex flex-col items-center rounded-[3px] border-2 px-2 py-2 text-xs font-bold",
                      method === m.value
                        ? "bg-cobalt text-card shadow-print-sm -rotate-1"
                        : "bg-card",
                    )}
                  >
                    <span aria-hidden className="text-lg">
                      {m.glyph}
                    </span>
                    {m.label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {showStripe && session.providerCheckout.clientSecret ? (
            <StripeForm
              publishableKey={session.providerCheckout.key}
              clientSecret={session.providerCheckout.clientSecret}
              amountLabel={amountLabel}
              onConfirmed={() =>
                verify(session.payment.id, { providerOrderId: session.providerCheckout.orderId })
              }
              onFailed={() => undefined}
            />
          ) : phase.kind === "confirming" || phase.kind === "verifying" ? (
            <div className="bg-mint-soft border-mint rounded-[3px] border-2 p-4">
              <Loading label="Confirming with the provider…" className="py-4" />
              <p className="text-center text-xs">
                Don&apos;t close this page. It takes a few seconds.
              </p>
            </div>
          ) : (
            <Button tone="rose" size="lg" className="w-full" busy={busy} onClick={start}>
              Pay {amountLabel} →
            </Button>
          )}

          {phase.kind === "failed" && (
            <div className="space-y-3">
              <ErrorState error={new Error(phase.message)} />
              {paymentId && (
                <Button tone="paper" size="sm" className="w-full" onClick={switchProvider}>
                  Try another provider
                </Button>
              )}
            </div>
          )}

          {phase.kind === "provider" && session?.providerCheckout.provider === "STRIPE" && (
            <Button
              tone="ghost"
              size="sm"
              className="w-full"
              onClick={() => setPhase({ kind: "idle" })}
            >
              Choose another way
            </Button>
          )}

          {(phase.kind === "idle" || phase.kind === "failed") && (
            <Button
              tone="ghost"
              size="sm"
              className="w-full"
              busy={cancelling}
              onClick={cancelCheckout}
            >
              Cancel this checkout
            </Button>
          )}

          <p className="text-ink-faint text-xs">
            Payments are confirmed by our server with the provider. Your card or bank is only
            charged once.
          </p>
        </aside>
      </div>
    </div>
  );
}
