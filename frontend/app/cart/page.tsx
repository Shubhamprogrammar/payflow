"use client";

import type { Cart, CartIssue } from "@/types/api";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useRequireAuth } from "@/components/layout/dashboard-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Loading, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { CART_KEY, canShop, useCart } from "@/hooks/use-cart";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMoney } from "@/lib/format";
import { cartApi } from "@/services/shop";

const ISSUE_TEXT: Record<CartIssue, string> = {
  UNAVAILABLE: "No longer for sale. Remove it to check out.",
  INSUFFICIENT_STOCK: "Not enough stock left. Lower the quantity.",
  SLOT_UNAVAILABLE: "That time was taken. Remove it and pick another.",
};

export default function CartPage() {
  const state = useRequireAuth();
  const cart = useCart();
  const queryClient = useQueryClient();
  // every cart call returns the whole cart: just store it
  const store = (next: Cart) => queryClient.setQueryData(CART_KEY, next);

  const setQuantity = useAction(
    ({ id, quantity }: { id: string; quantity: number }) => cartApi.setQuantity(id, quantity),
    { onSuccess: store },
  );
  const remove = useAction(cartApi.remove, { success: "Removed", onSuccess: store });
  const clear = useAction(() => cartApi.clear(), { success: "Basket emptied", onSuccess: store });

  if (state.status !== "signed-in") return <Loading />;
  if (!canShop(state.user.role)) {
    return (
      <div className="mx-auto max-w-xl px-6 py-20">
        <EmptyState title="Staff accounts have no basket" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <PageHeader kicker="Your basket" title="What you're taking home" />
      <QueryState query={cart}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              title="Your basket is empty"
              action={
                <ButtonLink href="/shop" tone="marigold">
                  Go browse
                </ButtonLink>
              }
            >
              Fill it with goods, downloads and bookings from any stall.
            </EmptyState>
          ) : (
            <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
              <ul className="space-y-4">
                {data.items.map((item, index) => (
                  <li
                    key={item.id}
                    className={cn(
                      "bg-card border-ink shadow-print flex gap-4 rounded-[3px] border-2 p-4",
                      index % 2 ? "rotate-[0.2deg]" : "-rotate-[0.2deg]",
                      item.issue && "bg-tomato-soft",
                    )}
                  >
                    <div className="border-ink bg-paper-deep halftone size-20 shrink-0 overflow-hidden rounded-[3px] border-2">
                      {item.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element -- seller storage
                        <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <Link
                            href={`/products/${item.productId}`}
                            className="font-display text-lg leading-tight font-bold hover:underline"
                          >
                            {item.title}
                          </Link>
                          {item.variantTitle && (
                            <p className="text-ink-soft text-sm">{item.variantTitle}</p>
                          )}
                          {item.slotStart && (
                            <p className="text-ink-soft text-sm">
                              Booked for {formatDateTime(item.slotStart)}
                            </p>
                          )}
                        </div>
                        <p className="font-display text-xl font-black">
                          {formatMoney(item.lineTotalPaise, data.currency ?? "INR")}
                        </p>
                      </div>
                      {item.issue && (
                        <p className="text-tomato mt-1 text-sm font-bold">
                          {ISSUE_TEXT[item.issue]}
                        </p>
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        {item.type === "PHYSICAL" ? (
                          <div className="border-ink bg-card flex items-center rounded-[3px] border-2">
                            <button
                              type="button"
                              aria-label="One less"
                              disabled={item.quantity <= 1 || setQuantity.isPending}
                              onClick={() =>
                                setQuantity.mutate({ id: item.id, quantity: item.quantity - 1 })
                              }
                              className="px-2.5 py-0.5 font-bold disabled:opacity-30"
                            >
                              −
                            </button>
                            <span className="border-ink min-w-9 border-x-2 px-2 py-0.5 text-center font-mono text-sm font-bold">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label="One more"
                              disabled={item.quantity >= item.maxQuantity || setQuantity.isPending}
                              onClick={() =>
                                setQuantity.mutate({ id: item.id, quantity: item.quantity + 1 })
                              }
                              className="px-2.5 py-0.5 font-bold disabled:opacity-30"
                            >
                              +
                            </button>
                          </div>
                        ) : (
                          <span className="font-mono text-xs">Qty 1</span>
                        )}
                        <span className="text-ink-faint font-mono text-xs">
                          {formatMoney(item.unitPricePaise, data.currency ?? "INR")} each
                        </span>
                        <button
                          type="button"
                          onClick={() => remove.mutate(item.id)}
                          className="ml-auto text-sm font-bold underline underline-offset-4"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              <aside className="receipt border-ink h-fit p-6 pb-10 shadow-none">
                <p className="text-center font-mono text-xs font-bold tracking-[0.25em] uppercase">
                  — Basket total —
                </p>
                <div className="dotted-rule my-4" />
                <div className="flex justify-between font-mono text-sm">
                  <span>Items</span>
                  <span>{data.itemCount}</span>
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="font-mono text-sm">Subtotal</span>
                  <span className="font-display text-3xl font-black">
                    {formatMoney(data.subtotalPaise, data.currency ?? "INR")}
                  </span>
                </div>
                <p className="text-ink-faint mt-2 text-xs">
                  Shipping and coupons are worked out at checkout.
                </p>
                <div className="dotted-rule my-4" />
                {data.hasIssues && (
                  <p className="text-tomato mb-3 text-sm font-bold">
                    Fix the marked lines before checking out.
                  </p>
                )}
                <ButtonLink
                  href="/checkout"
                  tone="rose"
                  size="lg"
                  className={cn("w-full", data.hasIssues && "pointer-events-none opacity-45")}
                  aria-disabled={data.hasIssues}
                >
                  Go to checkout →
                </ButtonLink>
                <Button
                  tone="ghost"
                  size="sm"
                  className="mt-3 w-full"
                  busy={clear.isPending}
                  onClick={() => clear.mutate(undefined)}
                >
                  Empty the basket
                </Button>
              </aside>
            </div>
          )
        }
      </QueryState>
    </div>
  );
}
