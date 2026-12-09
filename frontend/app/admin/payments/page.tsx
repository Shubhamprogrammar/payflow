"use client";

import type { PaymentStatus } from "@/types/api";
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
import { formatDateTime, formatMoney, humanize } from "@/lib/format";
import { allPaymentsApi } from "@/services/admin";

const STATUSES: PaymentStatus[] = [
  "CREATED",
  "PENDING",
  "AUTHORIZED",
  "CAPTURED",
  "FAILED",
  "CANCELLED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
];

export default function AdminPaymentsPage() {
  const [status, setStatus] = useState<PaymentStatus | "">("");
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState({ userId: "", checkoutId: "" });
  const [ids, setIds] = useState({ userId: "", checkoutId: "" });

  const query = useQuery({
    queryKey: ["admin", "payments", status, page, ids],
    queryFn: () =>
      allPaymentsApi.list({
        page,
        status: status || undefined,
        userId: ids.userId || undefined,
        checkoutId: ids.checkoutId || undefined,
      }),
  });

  return (
    <>
      <PageHeader kicker="Money in" title="The till roll">
        One payment per checkout; every card or UPI try behind it is an attempt. A payment stuck in{" "}
        <em>authorized</em> is a capture whose answer was lost: reconcile it.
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
            setIds({ userId: draft.userId.trim(), checkoutId: draft.checkoutId.trim() });
            setPage(1);
          }}
        >
          <ToolbarLabel label="User id">
            <BareInput
              value={draft.userId}
              onChange={(event) => setDraft({ ...draft, userId: event.target.value })}
              className="w-56 font-mono text-xs"
            />
          </ToolbarLabel>
          <ToolbarLabel label="Checkout id">
            <BareInput
              value={draft.checkoutId}
              onChange={(event) => setDraft({ ...draft, checkoutId: event.target.value })}
              className="w-56 font-mono text-xs"
            />
          </ToolbarLabel>
          <Button type="submit" size="sm">
            Filter
          </Button>
        </form>
      </Toolbar>
      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(p) => p.id}
              rowHref={(p) => `/admin/payments/${p.id}`}
              empty={<EmptyState title="No payments match" />}
              columns={[
                {
                  header: "Payment",
                  cell: (p) => (
                    <div>
                      <Mono>{p.id}</Mono>
                      <p className="text-ink-soft text-xs">
                        {p.provider}
                        {p.method && ` · ${humanize(p.method)}`}
                      </p>
                    </div>
                  ),
                },
                {
                  header: "Status",
                  cell: (p) => (
                    <div>
                      <Stamp status={p.status} />
                      {p.lastError?.description && (
                        <p className="text-tomato mt-1 max-w-56 truncate text-xs">
                          {p.lastError.description}
                        </p>
                      )}
                    </div>
                  ),
                },
                { header: "Created", cell: (p) => formatDateTime(p.createdAt) },
                {
                  header: "Amount",
                  align: "right",
                  cell: (p) => (
                    <span className="font-bold">{formatMoney(p.amountPaise, p.currency)}</span>
                  ),
                },
                {
                  header: "Refunded",
                  align: "right",
                  cell: (p) => (p.refundedPaise ? formatMoney(p.refundedPaise, p.currency) : "—"),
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
