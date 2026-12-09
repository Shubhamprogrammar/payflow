"use client";

import type { CustomerOrder, OrderStatus } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ButtonLink } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDate, formatMoney } from "@/lib/format";
import { myOrdersApi } from "@/services/shop";

const STATUSES: OrderStatus[] = [
  "PAID",
  "PENDING_PAYMENT",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
  "EXPIRED",
  "CANCELLED",
];

export default function MyOrdersPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<OrderStatus | "">("");
  const query = useQuery({
    queryKey: ["orders", "mine", page, status],
    queryFn: () => myOrdersApi.list({ page, status: status || undefined }),
  });

  return (
    <>
      <PageHeader kicker="My Pocket" title="Orders">
        One order per store you bought from. Open one to see its receipt.
      </PageHeader>
      <div className="mb-5">
        <Chips
          options={STATUSES}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </div>
      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable<CustomerOrder>
              rows={data.items}
              rowKey={(order) => order.id}
              rowHref={(order) => `/account/orders/${order.id}`}
              columns={[
                {
                  header: "Order",
                  cell: (order) => <span className="font-mono font-bold">{order.orderNumber}</span>,
                },
                { header: "Store", cell: (order) => order.storeName },
                { header: "Date", cell: (order) => formatDate(order.createdAt) },
                {
                  header: "Items",
                  cell: (order) => order.items.reduce((sum, item) => sum + item.quantity, 0),
                },
                { header: "Status", cell: (order) => <Stamp status={order.status} /> },
                {
                  header: "Total",
                  align: "right",
                  cell: (order) => (
                    <span className="font-bold">
                      {formatMoney(order.totals.totalPaise, order.currency)}
                    </span>
                  ),
                },
              ]}
              empty={
                <EmptyState
                  title={status ? "No orders with that stamp" : "No orders yet"}
                  action={
                    <ButtonLink href="/shop" tone="marigold">
                      Browse the bazaar
                    </ButtonLink>
                  }
                />
              }
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}
