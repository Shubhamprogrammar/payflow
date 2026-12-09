import type { PlatformAnalytics } from "@/types/api";
import Link from "next/link";
import { BarChart } from "@/components/ui/bar-chart";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Stat, StatGrid } from "@/components/ui/stat";
import { EmptyState } from "@/components/ui/states";
import { formatBps, formatDate, formatMoney, humanize, shortId } from "@/lib/format";

export function SummaryStats({ report }: { report: PlatformAnalytics }) {
  const { summary, window } = report;
  const money = (paise: number) => formatMoney(paise, window.currency);
  return (
    <StatGrid>
      <Stat
        label="Gross sales"
        tone="cobalt"
        value={money(summary.grossSalesPaise)}
        note={`${summary.orders} orders`}
      />
      <Stat
        label="Net sales"
        tone="mint"
        value={money(summary.netSalesPaise)}
        note={`Avg order ${money(summary.averageOrderPaise)}`}
      />
      <Stat
        label="Commission"
        tone="marigold"
        value={money(summary.commissionPaise)}
        note={`GST held ${money(summary.taxPaise)}`}
      />
      <Stat
        label="Refund rate"
        tone="rose"
        value={formatBps(summary.refundRateBps)}
        note={`${summary.refunds} refunds · ${money(summary.refundedPaise)}`}
      />
    </StatGrid>
  );
}

// the full platform report: chart, payments, top lists
export function AnalyticsReport({ report }: { report: PlatformAnalytics }) {
  const currency = report.window.currency;
  const money = (paise: number) => formatMoney(paise, currency);
  return (
    <div className="space-y-8">
      <p className="font-mono text-[11px] tracking-widest uppercase">
        {formatDate(report.window.from)} → {formatDate(report.window.to)} · by{" "}
        {report.window.interval} · {report.window.timezone}
      </p>
      <SummaryStats report={report} />

      <Card>
        <CardHeader title="Sales by period" />
        <div className="p-5">
          {report.series.length === 0 ? (
            <EmptyState title="No sales in this window" />
          ) : (
            <BarChart
              data={report.series.map((p) => ({
                label: p.period,
                value: p.grossSalesPaise,
                secondary: p.refundedPaise,
              }))}
              format={money}
              primaryLabel="Gross"
              secondaryLabel="Refunded"
            />
          )}
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Payments">
            <span className="font-display text-xl font-black">
              {formatBps(report.payments.successRateBps)} success
            </span>
          </CardHeader>
          <div className="p-5">
            <p className="mb-4 font-mono text-xs">
              {report.payments.attempts} attempts · {report.payments.captured} captured ·{" "}
              {report.payments.failed} failed
            </p>
            <ul className="space-y-3">
              {report.payments.byProvider.map((p) => (
                <li key={p.provider}>
                  <div className="mb-1 flex justify-between text-sm">
                    <span className="font-bold">{p.provider}</span>
                    <span className="font-mono text-xs">
                      {formatBps(p.successRateBps)} · {p.captured}/{p.attempts} ·{" "}
                      {money(p.capturedPaise)}
                    </span>
                  </div>
                  <div className="border-ink bg-paper-deep h-4 rounded-full border-2">
                    <div
                      className="bg-mint border-ink h-full rounded-full border-r-2"
                      style={{ width: `${Math.min(100, p.successRateBps / 100)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </Card>
        <Card>
          <CardHeader title="Captured by method" />
          <div className="p-5">
            <DetailList
              items={report.payments.byMethod.map((m) => [humanize(m.method), m.captured])}
            />
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="font-display mb-3 text-xl font-bold">Top sellers</h2>
          <DataTable
            rows={report.topSellers}
            rowKey={(row) => row.sellerId}
            rowHref={(row) => `/admin/settlements/sellers/${row.sellerId}`}
            empty={<EmptyState title="No sellers sold yet" />}
            columns={[
              {
                header: "Store",
                cell: (row) => (
                  <div>
                    <p className="font-bold">{row.storeName}</p>
                    <p className="text-ink-faint font-mono text-[10px]">{shortId(row.sellerId)}</p>
                  </div>
                ),
              },
              { header: "Orders", align: "right", cell: (row) => row.orders },
              { header: "Gross", align: "right", cell: (row) => money(row.grossSalesPaise) },
            ]}
          />
        </section>
        <section>
          <h2 className="font-display mb-3 text-xl font-bold">Top products</h2>
          <DataTable
            rows={report.topProducts}
            rowKey={(row) => row.productId}
            empty={<EmptyState title="No products sold yet" />}
            columns={[
              {
                header: "Product",
                cell: (row) => (
                  <Link href={`/products/${row.productId}`} className="font-bold hover:underline">
                    {row.title}
                  </Link>
                ),
              },
              { header: "Type", cell: (row) => humanize(row.type) },
              { header: "Qty", align: "right", cell: (row) => row.quantity },
              { header: "Revenue", align: "right", cell: (row) => money(row.revenuePaise) },
            ]}
          />
        </section>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        <Card tone="rose">
          <CardHeader title="Bookings" />
          <div className="px-5 py-2">
            <DetailList
              items={[
                ["Upcoming", report.bookings.upcoming],
                ["Completed", report.bookings.completed],
                ["Cancelled", report.bookings.cancelled],
                ["No-shows", report.bookings.noShow],
                ["Cancel rate", formatBps(report.bookings.cancellationRateBps)],
                ["No-show rate", formatBps(report.bookings.noShowRateBps)],
              ]}
            />
          </div>
        </Card>
        <Card tone="marigold">
          <CardHeader title="Growth" />
          <div className="px-5 py-2">
            <DetailList
              items={[
                ["New customers", report.growth.newCustomers],
                ["New sellers", report.growth.newSellers],
              ]}
            />
          </div>
        </Card>
        <Card tone="mint">
          <CardHeader title="Payouts" />
          <div className="px-5 py-2">
            <DetailList
              items={[
                ["Processed", report.payouts.processed],
                ["Paid to sellers", money(report.payouts.processedPaise)],
                ["Seller earnings", money(report.summary.sellerEarningsPaise)],
              ]}
            />
          </div>
        </Card>
      </div>
    </div>
  );
}
