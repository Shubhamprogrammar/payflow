"use client";

import { useEffect, useRef, useState } from "react";
import {
  loadStripe,
  type StripeElements,
  type StripeInstance,
} from "@/components/checkout/providers";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/states";

// stripe's payment element mounted inside our page
export function StripeForm({
  publishableKey,
  clientSecret,
  amountLabel,
  onConfirmed,
  onFailed,
}: {
  publishableKey: string;
  clientSecret: string;
  amountLabel: string;
  onConfirmed: () => void;
  onFailed: (message: string) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const stripeRef = useRef<{ stripe: StripeInstance; elements: StripeElements } | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;
    loadStripe(publishableKey)
      .then((stripe) => {
        if (cancelled || !mountRef.current) return;
        const elements = stripe.elements({
          clientSecret,
          appearance: {
            theme: "flat",
            variables: { colorPrimary: "#2c4bff", borderRadius: "3px", colorBackground: "#fffaf0" },
          },
        });
        const element = elements.create("payment");
        element.mount(mountRef.current);
        destroy = () => element.destroy();
        stripeRef.current = { stripe, elements };
        setReady(true);
      })
      .catch((cause: Error) => {
        if (!cancelled) setError(cause.message);
      });
    return () => {
      cancelled = true;
      destroy?.();
      stripeRef.current = null;
    };
  }, [publishableKey, clientSecret]);

  const pay = async () => {
    const current = stripeRef.current;
    if (!current) return;
    setBusy(true);
    setError(null);
    const submitted = await current.elements.submit();
    if (submitted.error) {
      setError(submitted.error.message ?? "Check the card details");
      setBusy(false);
      return;
    }
    const result = await current.stripe.confirmPayment({
      elements: current.elements,
      redirect: "if_required",
      confirmParams: { return_url: window.location.href },
    });
    setBusy(false);
    if (result.error) {
      const message = result.error.message ?? "The payment was declined";
      setError(message);
      onFailed(message);
      return;
    }
    // the server asks stripe what really happened
    onConfirmed();
  };

  return (
    <div className="space-y-4">
      {!ready && !error && <Loading label="Opening the card machine…" />}
      <div ref={mountRef} />
      {error && <p className="text-tomato text-sm font-bold">{error}</p>}
      {ready && (
        <Button tone="cobalt" size="lg" className="w-full" busy={busy} onClick={pay}>
          Pay {amountLabel}
        </Button>
      )}
    </div>
  );
}
