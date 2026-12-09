"use client";

import type { ShippingAddress } from "@/types/api";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { StoreReceipt, TotalsLines } from "@/components/checkout/receipt";
import { useRequireAuth } from "@/components/layout/dashboard-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { BareInput, TextField } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, Loading } from "@/components/ui/states";
import { useToast } from "@/hooks/use-toast";
import { errorMessage, isApiClientError } from "@/lib/api-client";
import { formatMoney, formatTime } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/http";
import { checkoutApi } from "@/services/shop";

const MAX_COUPONS = 5;

export default function CheckoutPage() {
  const state = useRequireAuth();
  const router = useRouter();
  const toast = useToast();
  const [coupons, setCoupons] = useState<string[]>([]);
  const [couponInput, setCouponInput] = useState("");
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<unknown>(null);
  // one key per attempt: a retry of the same order reuses it, any change starts a new one
  const keyRef = useRef<string | null>(null);
  const resetKey = () => {
    keyRef.current = null;
  };

  const signedIn = state.status === "signed-in";
  const current = useQuery({
    queryKey: ["checkout", "current"],
    queryFn: checkoutApi.current,
    enabled: signedIn,
  });
  const preview = useQuery({
    queryKey: ["checkout", "preview", coupons],
    queryFn: () => checkoutApi.preview(coupons),
    enabled: signedIn,
    retry: false,
  });

  if (!signedIn) return <Loading />;

  const addCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    if (!code || coupons.includes(code) || coupons.length >= MAX_COUPONS) return;
    setCoupons([...coupons, code]);
    setCouponInput("");
    resetKey();
  };

  const place = async (form: HTMLFormElement | null) => {
    const data = preview.data;
    if (!data) return;
    let shippingAddress: ShippingAddress | undefined;
    if (data.requiresShippingAddress) {
      if (!form?.reportValidity()) return;
      const f = Object.fromEntries(new FormData(form)) as Record<string, string>;
      shippingAddress = {
        name: f.name ?? "",
        phone: f.phone ?? "",
        line1: f.line1 ?? "",
        line2: f.line2 || null,
        city: f.city ?? "",
        state: f.state ?? "",
        postalCode: f.postalCode ?? "",
        country: (f.country ?? "IN").toUpperCase(),
      };
    }
    keyRef.current ??= newIdempotencyKey();
    setPlacing(true);
    setPlaceError(null);
    try {
      const checkout = await checkoutApi.create(
        { couponCodes: coupons, shippingAddress },
        keyRef.current,
      );
      router.push(`/checkout/${checkout.id}/pay`);
    } catch (error) {
      setPlaceError(error);
      toast(errorMessage(error), "error");
      // a final refusal will not change on retry: start fresh next time
      if (isApiClientError(error) && error.status !== 409 && error.status < 500) resetKey();
    } finally {
      setPlacing(false);
    }
  };

  const open = current.data?.status === "PENDING_PAYMENT" ? current.data : null;
  const previewError = preview.error;
  const emptyCart =
    isApiClientError(previewError) &&
    previewError.status === 400 &&
    /empty/i.test(previewError.message);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <PageHeader kicker="Checkout" title="Wrap it up" />

      {open && (
        <div className="bg-marigold border-ink shadow-print mb-8 flex flex-wrap items-center justify-between gap-3 rounded-[3px] border-2 px-5 py-4">
          <p className="text-sm">
            <span className="font-bold">You have an order waiting for payment</span> ·{" "}
            {formatMoney(open.totals.totalPaise, open.currency)} · held until{" "}
            {formatTime(open.expiresAt)}. Placing a new order replaces it.
          </p>
          <ButtonLink href={`/checkout/${open.id}/pay`} tone="ink" size="sm">
            Resume payment →
          </ButtonLink>
        </div>
      )}

      {emptyCart ? (
        <EmptyState
          title="Nothing to check out"
          action={
            <ButtonLink href="/shop" tone="marigold">
              Go browse
            </ButtonLink>
          }
        >
          Your basket is empty.
        </EmptyState>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
          <div className="space-y-6">
            <Card>
              <CardHeader title="Coupons" />
              <div className="space-y-3 p-5">
                <form
                  className="flex gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    addCoupon();
                  }}
                >
                  <BareInput
                    value={couponInput}
                    onChange={(event) => setCouponInput(event.target.value)}
                    placeholder="SUMMER10"
                    aria-label="Coupon code"
                    maxLength={30}
                    className="font-mono uppercase"
                  />
                  <Button type="submit" tone="cobalt" disabled={coupons.length >= MAX_COUPONS}>
                    Apply
                  </Button>
                </form>
                <p className="text-ink-faint text-xs">One coupon per stall, up to {MAX_COUPONS}.</p>
                {coupons.length > 0 && (
                  <ul className="flex flex-wrap gap-2">
                    {coupons.map((code) => (
                      <li
                        key={code}
                        className="bg-mint-soft border-ink flex items-center gap-2 rounded-full border-2 border-dashed px-3 py-0.5 font-mono text-xs font-bold"
                      >
                        {code}
                        <button
                          type="button"
                          aria-label={`Remove coupon ${code}`}
                          onClick={() => {
                            setCoupons(coupons.filter((c) => c !== code));
                            resetKey();
                          }}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>

            {preview.data?.requiresShippingAddress && (
              <Card>
                <CardHeader title="Ship to" />
                <form
                  id="address"
                  onChange={resetKey}
                  onSubmit={(event) => event.preventDefault()}
                  className="grid gap-4 p-5 sm:grid-cols-2"
                >
                  <TextField label="Full name" name="name" required autoComplete="name" />
                  <TextField label="Phone" name="phone" required autoComplete="tel" type="tel" />
                  <TextField
                    label="Address line 1"
                    name="line1"
                    required
                    autoComplete="address-line1"
                    className="sm:col-span-2"
                  />
                  <TextField
                    label="Address line 2"
                    name="line2"
                    autoComplete="address-line2"
                    className="sm:col-span-2"
                  />
                  <TextField label="City" name="city" required autoComplete="address-level2" />
                  <TextField label="State" name="state" required autoComplete="address-level1" />
                  <TextField
                    label="PIN / postal code"
                    name="postalCode"
                    required
                    autoComplete="postal-code"
                  />
                  <TextField
                    label="Country (2 letters)"
                    name="country"
                    required
                    defaultValue="IN"
                    maxLength={2}
                    minLength={2}
                    autoComplete="country"
                  />
                </form>
              </Card>
            )}

            {preview.isPending ? (
              <Loading label="Totting it up…" />
            ) : previewError ? (
              <div className="space-y-3">
                <ErrorState error={previewError} />
                {isApiClientError(previewError) && previewError.status === 409 && (
                  <ButtonLink href="/cart" tone="paper" size="sm">
                    Fix the basket
                  </ButtonLink>
                )}
              </div>
            ) : (
              <div className="grid gap-6 sm:grid-cols-2">
                {preview.data?.orders.map((order, index) => (
                  <StoreReceipt
                    key={order.storeId}
                    storeName={order.storeName}
                    items={order.items}
                    totals={order.totals}
                    coupon={order.coupon}
                    currency={preview.data.currency}
                    className={index % 2 ? "rotate-1" : "-rotate-1"}
                  />
                ))}
              </div>
            )}
          </div>

          <aside className="bg-card border-ink shadow-print-lg h-fit rounded-[3px] border-2 p-6 lg:sticky lg:top-24">
            <p className="font-display text-2xl font-black">Grand total</p>
            <p className="text-ink-faint mb-4 text-xs">
              Worked out by the server from today&apos;s prices.
            </p>
            {preview.data ? (
              <TotalsLines totals={preview.data.totals} currency={preview.data.currency} big />
            ) : (
              <p className="text-ink-faint font-mono text-sm">—</p>
            )}
            {placeError !== null && <ErrorState error={placeError} className="mt-4" />}
            <Button
              tone="rose"
              size="lg"
              className="mt-6 w-full"
              busy={placing}
              disabled={!preview.data}
              onClick={() => place(document.getElementById("address") as HTMLFormElement | null)}
            >
              Place order & pay →
            </Button>
            <p className="text-ink-faint mt-3 text-xs">
              Stock and booked times are held for you while you pay.{" "}
              <Link href="/cart" className="underline">
                Back to basket
              </Link>
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}
