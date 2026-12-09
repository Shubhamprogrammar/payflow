"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { TypeTag } from "@/components/shop/product-card";
import { BarChart } from "@/components/ui/bar-chart";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { Chips } from "@/components/ui/chips";
import { PageHeader } from "@/components/ui/page-header";
import { Stat, StatGrid } from "@/components/ui/stat";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatBps, formatDate, formatMoney } from "@/lib/format";
import { sellerAnalyticsApi } from "@/services/seller";
import type { ProductType } from "@/types/api";

const WINDOWS = ["7", "30", "90", "365"] as const;
const INTERVALS = ["day", "week", "month"] as const;
type Window = (typeof WINDOWS)[number];
type Interval = (typeof INTERVALS)[number];

const isProductType = (type: string): type is ProductType =>
  type === "PHYSICAL" || type === "DIGITAL" || type === "SERVICE";

function Analytics() {
  const [windowDays, setWindowDays] = useState<Window>("30");
  const [interval, setStep] = useState<Interval>("day");
  // the window ends "now", fixed when the page opens
  const [now] = useState(() => Date.now());
  const from = new Date(now - Number(windowDays) * 86_400_000).toISOString();
  const to = new Date(now).toISOString();

  const query = useQuery({
    queryKey: ["seller", "analytics", windowDays, interval],
    queryFn: () => sellerAnalyticsApi.get({ from, to, interval }),
  });

  return (
    <>
      <PageHeader kicker="Analytics" title="How the stall is doing" />
      <div className="mb-6 flex flex-wrap items-center gap-6">
        <Chips
          options={WINDOWS}
          value={windowDays}
          onChange={(value) => value && setWindowDays(value)}
          allLabel={null}
          label={(value) => `${value} days`}
        />
        <Chips
          options={INTERVALS}
          value={interval}
          onChange={(value) => value && setStep(value)}
          allLabel={null}
          label={(value) => `by ${value}`}
        />
      </div>

      <QueryState query={query} loadingLabel="Adding up the receipts…">
        {(data) => {
          const money = (paise: number) => formatMoney(paise, data.window.currency);
          return (
            <div className="space-y-8">
              <StatGrid>
                <Stat
                  tone="cobalt"
                  label="Gross sales"
                  value={money(data.summary.grossSalesPaise)}
                  note={`${data.summary.orders} orders`}
                />
                <Stat
                  tone="rose"
                  label="Refunded"
                  value={money(data.summary.refundedPaise)}
                  note={`${data.summary.refunds} refunds · ${formatBps(data.summary.refundRateBps)}`}
                />
                <Stat
                  tone="marigold"
                  label="Net sales"
                  value={money(data.summary.netSalesPaise)}
                  note={`avg. order ${money(data.summary.averageOrderPaise)}`}
                />
                <Stat
                  tone="mint"
                  label="Your earnings"
                  value={money(data.summary.sellerEarningsPaise)}
                  note={`after ${money(data.summary.commissionPaise)} commission & ${money(data.summary.taxPaise)} GST`}
                />
              </StatGrid>

              <Card>
                <CardHeader title="Sales over time">
                  <span className="font-mono text-[11px]">
                    {formatDate(data.window.from)} → {formatDate(data.window.to)} ·{" "}
                    {data.window.timezone}
                  </span>
                </CardHeader>
                <div className="p-5">
                  {data.series.length === 0 ? (
                    <EmptyState title="No sales in this window" />
                  ) : (
                    <BarChart
                      data={data.series.map((period) => ({
                        label: period.period,
                        value: period.grossSalesPaise,
                        secondary: period.refundedPaise,
                      }))}
                      format={money}
                      primaryLabel="Gross sales"
                      secondaryLabel="Refunded"
                    />
                  )}
                </div>
              </Card>

              <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
                <Card>
                  <CardHeader title="Best sellers" />
                  {data.topProducts.length === 0 ? (
                    <p className="text-ink-soft px-5 py-4 text-sm">Nothing sold yet.</p>
                  ) : (
                    <ol className="divide-ink/20 divide-y divide-dashed">
                      {data.topProducts.map((product, index) => (
                        <li key={product.productId} className="flex items-center gap-4 px-5 py-3">
                          <span className="font-display w-8 text-2xl font-black italic">
                            {index + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-bold">{product.title}</p>
                            <div className="mt-1 flex items-center gap-2">
                              {isProductType(product.type) && <TypeTag type={product.type} />}
                              <span className="font-mono text-[11px]">{product.quantity} sold</span>
                            </div>
                          </div>
                          <span className="font-bold tabular-nums">
                            {money(product.revenuePaise)}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </Card>
                <Card tone="rose">
                  <CardHeader title="The diary" />
                  <div className="px-5 py-3">
                    <DetailList
                      items={[
                        ["Upcoming", data.bookings.upcoming],
                        ["Completed", data.bookings.completed],
                        ["Cancelled", data.bookings.cancelled],
                        ["No-shows", data.bookings.noShow],
                        ["Cancellation rate", formatBps(data.bookings.cancellationRateBps)],
                        ["No-show rate", formatBps(data.bookings.noShowRateBps)],
                      ]}
                    />
                  </div>
                </Card>
              </div>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}

export default function SellerAnalyticsPage() {
  return (
    <SellerGate>
      <Analytics />
    </SellerGate>
  );
}
