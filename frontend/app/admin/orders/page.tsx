"use client";

import type { OrderStatus } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Mono, Toolbar, ToolbarLabel } from "@/components/admin/toolbar";
import { Button } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { BareInput } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney } from "@/lib/format";
import { allOrdersApi } from "@/services/admin";

const STATUSES: OrderStatus[] = [
  "PENDING_PAYMENT",
  "PAID",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
  "EXPIRED",
  "CANCELLED",
];

const EMPTY = { storeId: "", sellerId: "", customerId: "" };

export default function AdminOrdersPage() {
  const [status, setStatus] = useState<OrderStatus | "">("");
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState(EMPTY);
  const [ids, setIds] = useState(EMPTY);

  const query = useQuery({
    queryKey: ["admin", "orders", status, page, ids],
    queryFn: () =>
      allOrdersApi.list({
        page,
        status: status || undefined,
        storeId: ids.storeId || undefined,
        sellerId: ids.sellerId || undefined,
        customerId: ids.customerId || undefined,
      }),
  });

  return (
    <>
      <PageHeader kicker="Market" title="Every order, every stall">
        One order per store per checkout. Totals and commission are the server&apos;s snapshot.
      </PageHeader>
      <div className="mb-4">
        <Chips
          options={STATUSES}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </div>
      <Toolbar>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setIds({
              storeId: draft.storeId.trim(),
              sellerId: draft.sellerId.trim(),
              customerId: draft.customerId.trim(),
            });
            setPage(1);
          }}
        >
          {(["storeId", "sellerId", "customerId"] as const).map((field) => (
            <ToolbarLabel key={field} label={field.replace("Id", " id")}>
              <BareInput
                value={draft[field]}
                onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                className="w-52 font-mono text-xs"
              />
            </ToolbarLabel>
          ))}
          <Button type="submit" size="sm">
            Filter
          </Button>
          <Button
            size="sm"
            tone="ghost"
            onClick={() => {
              setDraft(EMPTY);
              setIds(EMPTY);
            }}
          >
            Clear
          </Button>
        </form>
      </Toolbar>
      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(o) => o.id}
              rowHref={(o) => `/admin/orders/${o.id}`}
              empty={<EmptyState title="No orders match" />}
              columns={[
                {
                  header: "Order",
                  cell: (o) => (
                    <div>
                      <p className="font-mono font-bold">{o.orderNumber}</p>
                      <p className="text-ink-soft text-xs">{o.storeName}</p>
                    </div>
                  ),
                },
                { header: "Status", cell: (o) => <Stamp status={o.status} /> },
                { header: "Customer", cell: (o) => <Mono>{o.customerId}</Mono> },
                { header: "Placed", cell: (o) => formatDateTime(o.createdAt) },
                {
                  header: "Total",
                  align: "right",
                  cell: (o) => (
                    <span className="font-bold">
                      {formatMoney(o.totals.totalPaise, o.currency)}
                    </span>
                  ),
                },
                {
                  header: "Commission",
                  align: "right",
                  cell: (o) => formatMoney(o.totals.commissionPaise, o.currency),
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
