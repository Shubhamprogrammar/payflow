"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { Stat, StatGrid } from "@/components/ui/stat";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatBps, formatDate, formatMoney } from "@/lib/format";
import { earningsApi, sellingOrdersApi } from "@/services/seller";

// the rates used on each order (they are frozen on the order when it is placed)
const ratesOf = (rates: number[]) => {
  const unique = [...new Set(rates)];
  return unique.map((bps) => formatBps(bps)).join(" / ");
};

function Commissions() {
  const [page, setPage] = useState(1);
  const earnings = useQuery({ queryKey: ["seller", "earnings"], queryFn: earningsApi.summary });
  const orders = useQuery({
    queryKey: ["seller", "orders", "commissions", page],
    queryFn: () => sellingOrdersApi.list({ page, status: "PAID" }),
  });

  return (
    <>
      <PageHeader kicker="Commissions" title="The market's cut">
        The platform sets the rates: a rate for you, for a category, or for everyone, with the most
        specific one winning. Commission is taken on the taxable value (price without GST). The rate
        is fixed on each order when it is placed, so later changes never touch old orders.
      </PageHeader>

      <QueryState query={earnings}>
        {(rows) => (
          <StatGrid className="mb-8">
            {rows.length === 0 ? (
              <Stat label="Commission paid" value={formatMoney(0)} />
            ) : (
              rows.map((row) => (
                <Stat
                  key={row.currency}
                  tone="rose"
                  label={`Commission · ${row.currency}`}
                  value={formatMoney(row.commissionPaise, row.currency)}
                  note={`on ${formatMoney(row.grossSalesPaise, row.currency)} gross`}
                />
              ))
            )}
          </StatGrid>
        )}
      </QueryState>

      <Card tone="marigold" className="mb-6 px-5 py-4 text-sm">
        <p className="font-mono text-[11px] font-bold tracking-widest uppercase">
          How it is worked out
        </p>
        <p className="mt-1">
          line price − coupon share = net · net ÷ (1 + GST) = taxable · taxable × rate = commission
          · you earn total − GST − commission. Refunds give back the commission on the refunded
          amount.
        </p>
      </Card>

      <QueryState query={orders}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(order) => order.id}
              rowHref={(order) => `/seller/orders/${order.id}`}
              empty={<EmptyState title="No paid orders yet" />}
              columns={[
                {
                  header: "Order",
                  cell: (order) => (
                    <div>
                      <p className="font-mono font-bold">{order.orderNumber}</p>
                      <p className="text-ink-faint text-[11px]">{formatDate(order.paidAt)}</p>
                    </div>
                  ),
                },
                { header: "Status", cell: (order) => <Stamp status={order.status} /> },
                {
                  header: "Rate",
                  cell: (order) => (
                    <span className="font-mono text-xs">
                      {ratesOf(order.items.map((item) => item.commissionBps))}
                    </span>
                  ),
                },
                {
                  header: "Taxable",
                  align: "right",
                  cell: (order) =>
                    formatMoney(
                      order.items.reduce((sum, item) => sum + item.taxablePaise, 0),
                      order.currency,
                    ),
                },
                {
                  header: "Commission",
                  align: "right",
                  cell: (order) => (
                    <span className="text-tomato font-bold">
                      {formatMoney(order.totals.commissionPaise, order.currency)}
                    </span>
                  ),
                },
                {
                  header: "You earn",
                  align: "right",
                  cell: (order) => (
                    <span className="text-mint font-bold">
                      {formatMoney(order.totals.sellerNetPaise, order.currency)}
                    </span>
                  ),
                },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}

export default function SellerCommissionsPage() {
  return (
    <SellerGate>
      <Commissions />
    </SellerGate>
  );
}
