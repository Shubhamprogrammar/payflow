"use client";

import type { RefundStatus } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { RefundActions } from "@/components/admin/refund-actions";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney, humanize } from "@/lib/format";
import { allRefundsApi } from "@/services/admin";

const STATUSES: RefundStatus[] = [
  "REQUESTED",
  "APPROVED",
  "PROCESSING",
  "SUCCEEDED",
  "FAILED",
  "REJECTED",
  "CANCELLED",
];

export default function AdminRefundsPage() {
  const [status, setStatus] = useState<RefundStatus | "">("");
  const [kind, setKind] = useState<"ORDER" | "RECOVERY" | "">("");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["admin", "refunds", status, kind, page],
    queryFn: () =>
      allRefundsApi.list({ page, status: status || undefined, kind: kind || undefined }),
  });

  return (
    <>
      <PageHeader kicker="Money in" title="Money going back">
        Customer requests, admin refunds and recovery refunds (money captured on an abandoned
        order). Failed ones can be retried; processing ones can be checked with the provider.
      </PageHeader>
      <div className="mb-5 flex flex-wrap gap-4">
        <Chips
          options={STATUSES}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
        <Chips
          options={["ORDER", "RECOVERY"] as const}
          value={kind}
          onChange={(value) => {
            setKind(value);
            setPage(1);
          }}
          allLabel="Any kind"
        />
      </div>
      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(r) => r.id}
              empty={<EmptyState title="No refunds here" />}
              columns={[
                {
                  header: "Refund",
                  cell: (r) => (
                    <Link href={`/admin/refunds/${r.id}`} className="block hover:underline">
                      <p className="font-bold">{humanize(r.reason)}</p>
                      <p className="text-ink-soft text-xs">
                        {humanize(r.kind)} · {r.provider} · {formatDateTime(r.createdAt)}
                      </p>
                    </Link>
                  ),
                },
                {
                  header: "Status",
                  cell: (r) => (
                    <div>
                      <Stamp status={r.status} />
                      {r.lastError?.description && (
                        <p className="text-tomato mt-1 max-w-52 truncate text-xs">
                          {r.lastError.description}
                        </p>
                      )}
                    </div>
                  ),
                },
                {
                  header: "Order",
                  cell: (r) =>
                    r.orderId ? (
                      <Link
                        href={`/admin/orders/${r.orderId}`}
                        className="text-cobalt text-xs underline"
                      >
                        open order
                      </Link>
                    ) : (
                      <span className="text-ink-faint text-xs">recovery</span>
                    ),
                },
                {
                  header: "Amount",
                  align: "right",
                  cell: (r) => (
                    <span className="font-bold">{formatMoney(r.amountPaise, r.currency)}</span>
                  ),
                },
                { header: "", align: "right", cell: (r) => <RefundActions refund={r} /> },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}
