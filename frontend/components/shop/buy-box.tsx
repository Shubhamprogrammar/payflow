"use client";

import type { Product } from "@/types/api";
import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { SlotPicker } from "@/components/shop/slot-picker";
import { Button, ButtonLink } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { CART_KEY, canShop } from "@/hooks/use-cart";
import { useToast } from "@/hooks/use-toast";
import { errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { formatBytes, formatDateTime, formatMoney } from "@/lib/format";
import { cartApi } from "@/services/shop";

// the price tag and "add to basket" panel of a product page
export function BuyBox({ product }: { product: Product }) {
  const { user, state } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const queryClient = useQueryClient();

  const variants = product.physical?.variants ?? [];
  const firstInStock = variants.find((v) => v.available > 0) ?? variants[0];
  const [sku, setSku] = useState<string | undefined>(firstInStock?.sku);
  const [quantity, setQuantity] = useState(1);
  const [slot, setSlot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);

  const variant = variants.find((v) => v.sku === sku);
  const price =
    variant?.pricePaise ??
    product.digital?.pricePaise ??
    product.service?.pricePaise ??
    product.pricePaise;
  const was =
    variant?.compareAtPricePaise ??
    product.digital?.compareAtPricePaise ??
    product.service?.compareAtPricePaise ??
    null;
  const maxQuantity = Math.min(10, variant?.available ?? 1);

  const soldOut = product.type === "PHYSICAL" && (!variant || variant.available <= 0);
  const needsSlot = product.type === "SERVICE" && !slot;

  const add = async () => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    setBusy(true);
    try {
      const cart = await cartApi.add({
        productId: product.id,
        sku: product.type === "PHYSICAL" ? sku : undefined,
        slotStart: product.type === "SERVICE" ? (slot ?? undefined) : undefined,
        quantity: product.type === "PHYSICAL" ? quantity : 1,
      });
      queryClient.setQueryData(CART_KEY, cart);
      toast("Added to your basket");
      setAdded(true);
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-card border-ink shadow-print-lg relative rounded-[3px] border-2 p-6">
      <span
        aria-hidden
        className="border-ink bg-paper absolute top-4 right-4 size-4 rounded-full border-2"
      />
      <div className="flex flex-wrap items-end gap-x-3 pr-6">
        <p className="font-display text-4xl font-black sm:text-5xl">
          {formatMoney(price, product.currency)}
        </p>
        {was !== null && was > price && (
          <p className="text-ink-faint mb-1 text-lg line-through">
            {formatMoney(was, product.currency)}
          </p>
        )}
      </div>
      <p className="text-ink-faint mt-1 font-mono text-[11px] tracking-wider uppercase">
        Price includes GST
        {product.physical && product.physical.shipping.chargePaise > 0
          ? ` · shipping ${formatMoney(product.physical.shipping.chargePaise, product.currency)}`
          : product.physical
            ? " · free shipping"
            : ""}
      </p>

      <div className="dotted-rule my-5" />

      {product.type === "PHYSICAL" && (
        <div className="space-y-4">
          {variants.length > 1 && (
            <fieldset>
              <legend className="mb-2 font-mono text-[11px] font-bold tracking-widest uppercase">
                Choose one
              </legend>
              <div className="flex flex-wrap gap-2">
                {variants.map((v) => {
                  const out = v.available <= 0;
                  return (
                    <button
                      key={v.sku}
                      type="button"
                      disabled={out}
                      aria-pressed={v.sku === sku}
                      onClick={() => {
                        setSku(v.sku);
                        setQuantity(1);
                      }}
                      className={cn(
                        "border-ink rounded-[3px] border-2 px-3 py-1.5 text-left text-sm font-semibold",
                        v.sku === sku ? "bg-marigold shadow-print-sm -rotate-1" : "bg-card",
                        out && "cursor-not-allowed line-through opacity-40",
                      )}
                    >
                      {v.title}
                      {v.options.length > 0 && (
                        <span className="text-ink-soft block text-[11px] font-normal">
                          {v.options.map((o) => `${o.name}: ${o.value}`).join(" · ")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          {variant && (
            <p className="font-mono text-xs">
              {variant.available > 0 ? (
                <span className="text-mint font-bold">{variant.available} left</span>
              ) : (
                <span className="text-tomato font-bold">Sold out</span>
              )}
              {" · "}ships in {product.physical?.shipping.processingDays ?? 0} day(s)
            </p>
          )}
          {!soldOut && (
            <div className="flex items-center gap-3">
              <span className="font-mono text-[11px] font-bold tracking-widest uppercase">Qty</span>
              <div className="border-ink flex items-center rounded-[3px] border-2">
                <button
                  type="button"
                  aria-label="One less"
                  disabled={quantity <= 1}
                  onClick={() => setQuantity(quantity - 1)}
                  className="px-3 py-1 font-bold disabled:opacity-30"
                >
                  −
                </button>
                <span className="border-ink min-w-10 border-x-2 px-2 py-1 text-center font-mono font-bold">
                  {quantity}
                </span>
                <button
                  type="button"
                  aria-label="One more"
                  disabled={quantity >= maxQuantity}
                  onClick={() => setQuantity(quantity + 1)}
                  className="px-3 py-1 font-bold disabled:opacity-30"
                >
                  +
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {product.digital && (
        <ul className="space-y-1.5 text-sm">
          <li>
            <span className="font-bold">File:</span> {product.digital.fileName ?? "added soon"}
            {product.digital.fileBytes ? ` (${formatBytes(product.digital.fileBytes)})` : ""}
          </li>
          <li>
            <span className="font-bold">Downloads:</span>{" "}
            {product.digital.downloadLimit ? `${product.digital.downloadLimit} times` : "unlimited"}
          </li>
          <li>
            <span className="font-bold">Access:</span>{" "}
            {product.digital.accessDays ? `${product.digital.accessDays} days` : "forever"}
          </li>
        </ul>
      )}

      {product.service && (
        <div className="space-y-3">
          <p className="text-sm">
            <span className="font-bold">{product.service.durationMinutes} min</span> ·{" "}
            {product.service.location === "ONLINE" ? "Online" : "In person"}
          </p>
          <SlotPicker product={product.id} value={slot} onChange={setSlot} />
          {slot && (
            <p className="bg-rose-soft border-ink rounded-[3px] border-2 border-dashed px-3 py-2 text-sm font-semibold">
              Booking {formatDateTime(slot)}
            </p>
          )}
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-3">
        {state.status !== "loading" && user && !canShop(user.role) ? (
          <p className="text-ink-soft text-sm">Staff accounts cannot buy.</p>
        ) : (
          <Button
            tone="rose"
            size="lg"
            busy={busy}
            disabled={soldOut || needsSlot}
            onClick={add}
            className="flex-1"
          >
            {soldOut ? "Sold out" : needsSlot ? "Pick a time first" : "Add to basket"}
          </Button>
        )}
        {added && (
          <ButtonLink href="/cart" tone="ink" size="lg">
            Basket →
          </ButtonLink>
        )}
      </div>
    </div>
  );
}
