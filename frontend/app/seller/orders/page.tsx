"use client";

import type { OrderStatus } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { StoreFilter } from "@/components/seller/store-filter";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney } from "@/lib/format";
import { sellingOrdersApi } from "@/services/seller";

const STATUSES: readonly OrderStatus[] = [
  "PAID",
  "PENDING_PAYMENT",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
  "EXPIRED",
  "CANCELLED",
];

function Orders() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<OrderStatus | "">("");
  const [storeId, setStoreId] = useState("");
  const query = useQuery({
    queryKey: ["seller", "orders", page, status, storeId],
    queryFn: () =>
      sellingOrdersApi.list({
        page,
        status: status || undefined,
        storeId: storeId || undefined,
      }),
  });

  return (
    <>
      <PageHeader
        kicker="Orders"
        title="The order spike"
        actions={
          <StoreFilter
            value={storeId}
            onChange={(value) => {
              setStoreId(value);
              setPage(1);
            }}
          />
        }
      >
        Every order slip from your stores. Only paid orders count towards your earnings.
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
            <DataTable
              rows={data.items}
              rowKey={(order) => order.id}
              rowHref={(order) => `/seller/orders/${order.id}`}
              empty={<EmptyState title="No slips on the spike">Orders will land here.</EmptyState>}
              columns={[
                {
                  header: "Order",
                  cell: (order) => (
                    <div>
                      <p className="font-mono font-bold">{order.orderNumber}</p>
                      <p className="text-ink-faint text-[11px]">{order.storeName}</p>
                    </div>
                  ),
                },
                {
                  header: "Placed",
                  cell: (order) => (
                    <span className="text-xs">{formatDateTime(order.createdAt)}</span>
                  ),
                },
                {
                  header: "Items",
                  cell: (order) => (
                    <span className="line-clamp-1 text-xs">
                      {order.items.map((item) => `${item.quantity}× ${item.title}`).join(", ")}
                    </span>
                  ),
                },
                { header: "Status", cell: (order) => <Stamp status={order.status} /> },
                {
                  header: "Total",
                  align: "right",
                  cell: (order) => formatMoney(order.totals.totalPaise, order.currency),
                },
                {
                  header: "You get",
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

export default function SellerOrdersPage() {
  return (
    <SellerGate>
      <Orders />
    </SellerGate>
  );
}
