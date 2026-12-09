"use client";

import type { Transfer, TransferStatus } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FilterBar, type FilterValues } from "@/components/admin/ledger-filter-bar";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatMoney, humanize, shortId } from "@/lib/format";
import { settlementsApi } from "@/services/admin";

export const TRANSFER_STATUSES: readonly TransferStatus[] = [
  "CALCULATED",
  "INITIATED",
  "PROCESSED",
  "SETTLED",
  "FAILED",
  "REVERSED",
];

export function TransferActions({ transfer }: { transfer: Transfer }) {
  const invalidate = [["admin", "settlements"]] as const;
  const sync = useAction(() => settlementsApi.syncTransfer(transfer.id), {
    success: (t) => `Transfer is ${humanize(t.status).toLowerCase()}`,
    invalidate,
  });
  const cancel = useAction(() => settlementsApi.cancelTransfer(transfer.id), {
    success: "Transfer cancelled; the money is still owed",
    invalidate,
  });
  return (
    <div className="flex justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
      {transfer.status !== "CALCULATED" && transfer.status !== "FAILED" && (
        <Button tone="paper" size="sm" busy={sync.isPending} onClick={() => sync.mutate(undefined)}>
          Sync
        </Button>
      )}
      {transfer.status === "CALCULATED" && (
        <Button
          tone="danger"
          size="sm"
          busy={cancel.isPending}
          onClick={() => cancel.mutate(undefined)}
        >
          Cancel
        </Button>
      )}
    </div>
  );
}

// payouts, one row each, with sync / cancel
export function TransferTable({ transfers }: { transfers: readonly Transfer[] }) {
  return (
    <DataTable
      rows={transfers}
      rowKey={(row) => row.id}
      rowHref={(row) => `/admin/settlements/transfers/${row.id}`}
      empty={<EmptyState title="No transfers" />}
      columns={[
        {
          header: "Seller",
          cell: (row) => (
            <Link
              href={`/admin/settlements/sellers/${row.sellerId}`}
              className="text-cobalt font-mono text-xs underline"
              onClick={(event) => event.stopPropagation()}
            >
              {shortId(row.sellerId)}
            </Link>
          ),
        },
        {
          header: "Amount",
          align: "right",
          cell: (row) => (
            <span className="font-bold">{formatMoney(row.amountPaise, row.currency)}</span>
          ),
        },
        {
          header: "Rail",
          cell: (row) => (
            <div className="font-mono text-[11px]">
              <p>{humanize(row.rail)}</p>
              <p className="text-ink-faint">{row.providerTransferId ?? row.accountId ?? "—"}</p>
            </div>
          ),
        },
        {
          header: "Status",
          cell: (row) => (
            <div>
              <Stamp status={row.status} />
              {row.lastError && (
                <p className="text-tomato mt-1 max-w-56 text-xs">
                  {row.lastError.description ?? row.lastError.code}
                </p>
              )}
            </div>
          ),
        },
        {
          header: "Last move",
          cell: (row) => (
            <span className="text-xs">
              {formatDateTime(
                row.reversedAt ??
                  row.failedAt ??
                  row.settledAt ??
                  row.processedAt ??
                  row.initiatedAt ??
                  row.createdAt,
              )}
            </span>
          ),
        },
        {
          header: "Batch",
          cell: (row) => (
            <Link
              href={`/admin/settlements/${row.settlementId}`}
              className="font-mono text-xs underline"
              onClick={(event) => event.stopPropagation()}
            >
              {shortId(row.settlementId)}
            </Link>
          ),
        },
        { header: "", align: "right", cell: (row) => <TransferActions transfer={row} /> },
      ]}
    />
  );
}

// a filterable, paged list of transfers. a fixed seller hides the seller filter.
export function TransfersTab({ sellerId }: { sellerId?: string }) {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<FilterValues>({});
  const query = useQuery({
    queryKey: ["admin", "settlements", "transfers", page, filters, sellerId],
    queryFn: () =>
      settlementsApi.transfers({
        page,
        status: filters.status as TransferStatus | undefined,
        sellerId: sellerId ?? filters.sellerId,
        settlementId: filters.settlementId,
      }),
  });
  return (
    <>
      <FilterBar
        fields={[
          { name: "status", label: "Status", type: "select", options: TRANSFER_STATUSES },
          ...(sellerId ? [] : [{ name: "sellerId", label: "Seller id" }]),
          { name: "settlementId", label: "Batch id" },
        ]}
        onApply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      <QueryState query={query}>
        {(data) => (
          <>
            <TransferTable transfers={data.items} />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}
