"use client";

import type { Transfer, TransferStatus } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { Card } from "@/components/ui/card";
import { Chips } from "@/components/ui/chips";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime, formatMoney, humanize } from "@/lib/format";
import { earningsApi } from "@/services/seller";

const STATUSES: readonly TransferStatus[] = [
  "INITIATED",
  "PROCESSED",
  "SETTLED",
  "FAILED",
  "REVERSED",
];

// the path a payout takes, with the time each stop was reached
const stopsOf = (transfer: Transfer) => {
  const failed = transfer.failedAt ?? transfer.reversedAt;
  return [
    { label: "Worked out", at: transfer.createdAt },
    { label: "Sent", at: transfer.initiatedAt },
    { label: "Processed", at: transfer.processedAt },
    failed
      ? { label: transfer.reversedAt ? "Reversed" : "Failed", at: failed, bad: true }
      : { label: "In your bank", at: transfer.settledAt },
  ];
};

function PayoutCard({ transfer }: { transfer: Transfer }) {
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-display text-3xl font-black">
            {formatMoney(transfer.amountPaise, transfer.currency)}
          </p>
          <p className="font-mono text-[11px]">
            {humanize(transfer.rail)} · batch of {formatDate(transfer.createdAt)}
            {transfer.providerTransferId && ` · ref ${transfer.providerTransferId}`}
          </p>
        </div>
        <Stamp status={transfer.status} className="text-xs" />
      </div>
      <ol className="mt-5 grid grid-cols-4 gap-2">
        {stopsOf(transfer).map((stop, index) => (
          <li key={stop.label} className="relative flex flex-col items-center text-center">
            {index > 0 && (
              <span
                aria-hidden
                className={cn(
                  "absolute top-2 right-1/2 h-0.5 w-full",
                  stop.at ? "bg-ink" : "border-ink/30 border-t-2 border-dashed",
                )}
              />
            )}
            <span
              aria-hidden
              className={cn(
                "border-ink relative z-10 size-4 rounded-full border-2",
                stop.at ? ("bad" in stop && stop.bad ? "bg-tomato" : "bg-mint") : "bg-card",
              )}
            />
            <span className="mt-1 text-xs font-bold">{stop.label}</span>
            <span className="text-ink-faint font-mono text-[10px]">
              {stop.at ? formatDateTime(stop.at) : "—"}
            </span>
          </li>
        ))}
      </ol>
      {transfer.lastError && (
        <p className="bg-tomato-soft border-tomato mt-4 rounded-[3px] border-2 px-3 py-2 text-xs">
          {transfer.lastError.description ?? transfer.lastError.code}. The money stays in your
          balance and goes out with a later payout.
        </p>
      )}
    </Card>
  );
}

function Payouts() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<TransferStatus | "">("");
  const query = useQuery({
    queryKey: ["seller", "payouts", page, status],
    queryFn: () => earningsApi.payouts({ page, status: status || undefined }),
  });

  return (
    <>
      <PageHeader kicker="Payouts" title="Money heading home">
        Payouts are made in batches from what is available after the hold period. If one fails, the
        money stays owed to you and is retried.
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
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="No payouts yet">
              Once your earnings clear the hold window they are paid out here.
            </EmptyState>
          ) : (
            <>
              <div className="space-y-5">
                {data.items.map((transfer) => (
                  <PayoutCard key={transfer.id} transfer={transfer} />
                ))}
              </div>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>
    </>
  );
}

export default function SellerSettlementsPage() {
  return (
    <SellerGate>
      <Payouts />
    </SellerGate>
  );
}
