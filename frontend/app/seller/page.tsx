"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { GREETING, usePartOfDay } from "@/hooks/use-part-of-day";
import { SellerGate } from "@/components/seller/seller-gate";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Loading, QueryState } from "@/components/ui/states";
import { useAuth } from "@/hooks/use-auth";
import { formatBps, formatDateTime, formatMoney } from "@/lib/format";
import {
  earningsApi,
  myProductsApi,
  sellerAnalyticsApi,
  sellingBookingsApi,
  sellingRefundsApi,
} from "@/services/seller";

const LOW_STOCK = 3;

const quickLinks = [
  { href: "/seller/products/new", label: "List a new product", tone: "bg-rose" },
  { href: "/seller/inventory", label: "Count the stock", tone: "bg-marigold" },
  { href: "/seller/coupons", label: "Print a coupon", tone: "bg-mint text-card" },
  { href: "/seller/store", label: "Dress the storefront", tone: "bg-cobalt text-card" },
] as const;

function Overview() {
  const { user } = useAuth();
  const [now] = useState(() => new Date().toISOString());

  const earnings = useQuery({ queryKey: ["seller", "earnings"], queryFn: earningsApi.summary });
  const analytics = useQuery({
    queryKey: ["seller", "analytics", "overview"],
    queryFn: () => sellerAnalyticsApi.get(),
  });
  const refunds = useQuery({
    queryKey: ["seller", "refunds", "requested-count"],
    queryFn: () => sellingRefundsApi.list({ status: "REQUESTED", limit: 1 }),
  });
  const bookings = useQuery({
    queryKey: ["seller", "bookings", "upcoming", now],
    queryFn: () => sellingBookingsApi.list({ status: "CONFIRMED", from: now, limit: 5 }),
  });
  const drafts = useQuery({
    queryKey: ["seller", "products", "drafts"],
    queryFn: () => myProductsApi.list({ status: "DRAFT", limit: 5 }),
  });
  const physical = useQuery({
    queryKey: ["seller", "products", "physical-stock"],
    queryFn: () => myProductsApi.list({ type: "PHYSICAL", limit: 100 }),
  });

  const lowStock =
    physical.data?.items.flatMap((product) =>
      (product.physical?.variants ?? [])
        .filter((variant) => variant.available <= LOW_STOCK && product.status !== "ARCHIVED")
        .map((variant) => ({ product, variant })),
    ) ?? [];

  const inr = earnings.data?.find((row) => row.currency === "INR") ?? earnings.data?.[0];

  const part = usePartOfDay();

  return (
    <>
      <PageHeader
        kicker="Today at the stall"
        title={
          <>
            {part ? GREETING[part] : "Hello"},{" "}
            <span className="text-rose italic">{user?.name.split(" ")[0]}</span>.
          </>
        }
        actions={
          <ButtonLink href="/seller/products/new" tone="rose">
            + New product
          </ButtonLink>
        }
      >
        Here is what the till, the diary and the shelves look like right now.
      </PageHeader>

      {earnings.isPending ? (
        <Loading />
      ) : (
        <StatGrid>
          <Stat
            tone="mint"
            label="Ready to pay out"
            value={formatMoney(inr?.availablePaise ?? 0, inr?.currency)}
            note="Clears the hold period"
          />
          <Stat
            tone="marigold"
            label="Still settling"
            value={formatMoney(inr?.pendingPaise ?? 0, inr?.currency)}
            note="Inside the hold window"
          />
          <Stat
            tone="cobalt"
            label="On its way"
            value={formatMoney(inr?.inTransitPaise ?? 0, inr?.currency)}
            note="Payouts in transit"
          />
          <Stat
            tone="rose"
            label="Paid out so far"
            value={formatMoney(inr?.paidOutPaise ?? 0, inr?.currency)}
          />
        </StatGrid>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader title="Last 30 days">
            <Link href="/seller/analytics" className="text-sm font-bold underline">
              Full report →
            </Link>
          </CardHeader>
          <div className="p-5">
            <QueryState query={analytics}>
              {(data) => (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
                  {[
                    ["Orders", String(data.summary.orders)],
                    [
                      "Gross sales",
                      formatMoney(data.summary.grossSalesPaise, data.window.currency),
                    ],
                    ["Net sales", formatMoney(data.summary.netSalesPaise, data.window.currency)],
                    [
                      "Your earnings",
                      formatMoney(data.summary.sellerEarningsPaise, data.window.currency),
                    ],
                    [
                      "Avg. order",
                      formatMoney(data.summary.averageOrderPaise, data.window.currency),
                    ],
                    ["Refund rate", formatBps(data.summary.refundRateBps)],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-ink-soft font-mono text-[10px] tracking-widest uppercase">
                        {label}
                      </dt>
                      <dd className="font-display text-xl font-black tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </QueryState>
          </div>
        </Card>

        <Card tone={refunds.data?.meta.total ? "rose" : "card"}>
          <CardHeader title="Waiting on you" />
          <ul className="divide-ink/20 divide-y divide-dashed px-5 py-2 text-sm">
            <li className="flex items-center justify-between py-3">
              <span>Refund requests to decide</span>
              <Link href="/seller/refunds" className="font-display text-2xl font-black underline">
                {refunds.data?.meta.total ?? "…"}
              </Link>
            </li>
            <li className="flex items-center justify-between py-3">
              <span>Draft products</span>
              <Link href="/seller/products" className="font-display text-2xl font-black underline">
                {drafts.data?.meta.total ?? "…"}
              </Link>
            </li>
            <li className="flex items-center justify-between py-3">
              <span>Variants running low (≤{LOW_STOCK})</span>
              <Link href="/seller/inventory" className="font-display text-2xl font-black underline">
                {physical.isPending ? "…" : lowStock.length}
              </Link>
            </li>
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Next in the diary">
            <Link href="/seller/bookings" className="text-sm font-bold underline">
              All bookings →
            </Link>
          </CardHeader>
          <div className="p-5">
            <QueryState query={bookings}>
              {(data) =>
                data.items.length === 0 ? (
                  <p className="text-ink-soft text-sm">No upcoming bookings.</p>
                ) : (
                  <ul className="space-y-2">
                    {data.items.map((booking) => (
                      <li
                        key={booking.id}
                        className="border-ink/30 flex items-center justify-between gap-3 border-b border-dashed pb-2 text-sm"
                      >
                        <span className="font-semibold">{booking.productTitle ?? "Service"}</span>
                        <span className="font-mono text-xs">
                          {formatDateTime(booking.slotStart)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              }
            </QueryState>
          </div>
        </Card>

        <Card>
          <CardHeader title="Shelves to tidy" />
          <div className="p-5">
            {physical.isPending || drafts.isPending ? (
              <Loading />
            ) : lowStock.length === 0 && !drafts.data?.items.length ? (
              <p className="text-ink-soft text-sm">Everything is stocked and published. Nice.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {drafts.data?.items.map((product) => (
                  <li key={product.id} className="flex items-center justify-between gap-3">
                    <Link
                      href={`/seller/products/${product.id}`}
                      className="font-semibold underline"
                    >
                      {product.title}
                    </Link>
                    <Stamp status="DRAFT" />
                  </li>
                ))}
                {lowStock.slice(0, 6).map(({ product, variant }) => (
                  <li
                    key={`${product.id}-${variant.sku}`}
                    className="flex items-center justify-between gap-3"
                  >
                    <Link
                      href={`/seller/products/${product.id}`}
                      className="font-semibold underline"
                    >
                      {product.title} · {variant.title}
                    </Link>
                    <span className="bg-tomato-soft border-tomato rounded-full border-2 px-2 font-mono text-xs font-bold">
                      {variant.available} left
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {quickLinks.map((link, index) => (
          <Link
            key={link.href}
            href={link.href}
            className={`border-ink shadow-print hover:shadow-print-lg font-display rounded-[3px] border-2 px-4 py-5 text-lg font-black transition-transform hover:-translate-y-1 ${link.tone} ${
              index % 2 ? "rotate-1" : "-rotate-1"
            }`}
          >
            {link.label} →
          </Link>
        ))}
      </div>
    </>
  );
}

export default function SellerOverviewPage() {
  return (
    <SellerGate>
      <Overview />
    </SellerGate>
  );
}
