"use client";

import type { Refund, RefundStatus } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDate, formatMoney, humanize } from "@/lib/format";
import { myRefundsApi } from "@/services/shop";

const STATUSES: RefundStatus[] = [
  "REQUESTED",
  "PROCESSING",
  "SUCCEEDED",
  "REJECTED",
  "CANCELLED",
  "FAILED",
];

export default function MyRefundsPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<RefundStatus | "">("");
  const query = useQuery({
    queryKey: ["refunds", "mine", page, status],
    queryFn: () => myRefundsApi.list({ page, status: status || undefined }),
  });
  const cancel = useAction(myRefundsApi.cancel, {
    success: "Refund request withdrawn",
    invalidate: [["refunds"], ["orders"]],
  });

  return (
    <>
      <PageHeader kicker="My Pocket" title="Refunds">
        Sellers review each request. Approved refunds go back to the way you paid.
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
            <DataTable<Refund>
              rows={data.items}
              rowKey={(refund) => refund.id}
              columns={[
                {
                  header: "Asked",
                  cell: (refund) => (
                    <Link
                      href={`/account/refunds/${refund.id}`}
                      className="font-bold underline underline-offset-4"
                    >
                      {formatDate(refund.createdAt)}
                    </Link>
                  ),
                },
                {
                  header: "Order",
                  cell: (refund) =>
                    refund.orderId ? (
                      <Link
                        href={`/account/orders/${refund.orderId}`}
                        className="text-cobalt font-mono font-bold underline"
                      >
                        Open order
                      </Link>
                    ) : (
                      "—"
                    ),
                },
                {
                  header: "Reason",
                  cell: (refund) => (
                    <div>
                      <p>{humanize(refund.reason)}</p>
                      {refund.decisionNote && (
                        <p className="text-ink-soft text-xs">Seller: “{refund.decisionNote}”</p>
                      )}
                    </div>
                  ),
                },
                { header: "Status", cell: (refund) => <Stamp status={refund.status} /> },
                {
                  header: "Amount",
                  align: "right",
                  cell: (refund) => (
                    <span className="font-bold">
                      {formatMoney(refund.amountPaise, refund.currency)}
                    </span>
                  ),
                },
                {
                  header: "",
                  align: "right",
                  cell: (refund) =>
                    refund.status === "REQUESTED" ? (
                      <Button
                        tone="paper"
                        size="sm"
                        busy={cancel.isPending && cancel.variables === refund.id}
                        onClick={() => cancel.mutate(refund.id)}
                      >
                        Withdraw
                      </Button>
                    ) : null,
                },
              ]}
              empty={
                <EmptyState title="No refunds">
                  Ask for one from an order&apos;s receipt page.
                </EmptyState>
              }
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}
