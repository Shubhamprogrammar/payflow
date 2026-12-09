"use client";

import type { LedgerAccountCode, JournalKind } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CURRENCIES, FilterBar, type FilterValues } from "@/components/admin/ledger-filter-bar";
import { JournalSheet } from "@/components/admin/ledger-journal";
import { DataTable } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney, humanize, shortId } from "@/lib/format";
import { ledgerApi } from "@/services/admin";

export const ACCOUNT_CODES: readonly LedgerAccountCode[] = [
  "PAYMENT_CLEARING",
  "GATEWAY_CLEARING",
  "SETTLEMENT_CLEARING",
  "SELLER_PAYABLE",
  "REFUND_LIABILITY",
  "TAX_LIABILITY",
  "COMMISSION_REVENUE",
  "GATEWAY_FEES",
  "PLATFORM_ADJUSTMENTS",
];

export const JOURNAL_KINDS: readonly JournalKind[] = [
  "CAPTURE",
  "GATEWAY_FEE",
  "ORDER_REFUND",
  "LATE_PAYMENT",
  "RECOVERY_REFUND",
  "ADJUSTMENT",
  "REVERSAL",
  "PAYOUT_INITIATED",
  "PAYOUT_PROCESSED",
  "PAYOUT_FAILED",
  "PAYOUT_REVERSED",
];

export function AccountsTab() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<FilterValues>({});
  const query = useQuery({
    queryKey: ["admin", "ledger", "accounts", page, filters],
    queryFn: () => ledgerApi.accounts({ page, ...filters }),
  });
  return (
    <>
      <FilterBar
        fields={[
          { name: "currency", label: "Currency", type: "select", options: CURRENCIES },
          { name: "code", label: "Account", type: "select", options: ACCOUNT_CODES },
          { name: "sellerId", label: "Seller id", placeholder: "seller id" },
        ]}
        onApply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(row) => row.id}
              empty={<EmptyState title="No accounts match" />}
              columns={[
                {
                  header: "Account",
                  cell: (row) => (
                    <div>
                      <p className="font-mono text-xs font-bold">{row.code}</p>
                      <p className="text-ink-soft text-xs">{row.name}</p>
                    </div>
                  ),
                },
                { header: "Type", cell: (row) => <Stamp status={row.type} /> },
                {
                  header: "Seller",
                  cell: (row) =>
                    row.sellerId ? (
                      <Link
                        href={`/admin/settlements/sellers/${row.sellerId}`}
                        className="text-cobalt font-mono text-xs underline"
                      >
                        {shortId(row.sellerId)}
                      </Link>
                    ) : (
                      <span className="text-ink-faint">platform</span>
                    ),
                },
                {
                  header: "Debits",
                  align: "right",
                  cell: (row) => formatMoney(row.debitsPaise, row.currency),
                },
                {
                  header: "Credits",
                  align: "right",
                  cell: (row) => formatMoney(row.creditsPaise, row.currency),
                },
                {
                  header: "Balance",
                  align: "right",
                  cell: (row) => (
                    <span className="font-bold">{formatMoney(row.balancePaise, row.currency)}</span>
                  ),
                },
                { header: "Lines", align: "right", cell: (row) => row.entryCount },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}

export function JournalsTab() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<FilterValues>({});
  const query = useQuery({
    queryKey: ["admin", "ledger", "journals", page, filters],
    queryFn: () => ledgerApi.journals({ page, limit: 10, ...filters }),
  });
  return (
    <>
      <FilterBar
        fields={[
          { name: "kind", label: "Kind", type: "select", options: JOURNAL_KINDS },
          { name: "currency", label: "Currency", type: "select", options: CURRENCIES },
          { name: "sourceType", label: "Source type", placeholder: "e.g. payment" },
          { name: "sourceId", label: "Source id" },
          { name: "sellerId", label: "Seller id" },
          { name: "orderId", label: "Order id" },
          { name: "from", label: "From", type: "date" },
          { name: "to", label: "To (excl.)", type: "date" },
        ]}
        onApply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      <QueryState query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="No journals posted here" />
          ) : (
            <>
              <div className="space-y-5">
                {data.items.map((journal) => (
                  <JournalSheet key={journal.id} journal={journal} />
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

export function EntriesTab() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<FilterValues>({});
  const query = useQuery({
    queryKey: ["admin", "ledger", "entries", page, filters],
    queryFn: () => ledgerApi.entries({ page, ...filters }),
  });
  return (
    <>
      <FilterBar
        fields={[
          { name: "code", label: "Account", type: "select", options: ACCOUNT_CODES },
          { name: "kind", label: "Kind", type: "select", options: JOURNAL_KINDS },
          { name: "currency", label: "Currency", type: "select", options: CURRENCIES },
          { name: "accountId", label: "Account id" },
          { name: "sellerId", label: "Seller id" },
          { name: "orderId", label: "Order id" },
        ]}
        onApply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(row) => row.id}
              rowHref={(row) => `/admin/ledger/journals/${row.journalId}`}
              empty={<EmptyState title="No ledger lines match" />}
              columns={[
                {
                  header: "Posted",
                  cell: (row) => <span className="text-xs">{formatDateTime(row.postedAt)}</span>,
                },
                {
                  header: "Account",
                  cell: (row) => <span className="font-mono text-xs">{row.accountCode}</span>,
                },
                { header: "Kind", cell: (row) => humanize(row.kind) },
                { header: "Side", cell: (row) => <Stamp status={row.side} /> },
                {
                  header: "Amount",
                  align: "right",
                  cell: (row) => formatMoney(row.amountPaise, row.currency),
                },
                {
                  header: "Seller · order",
                  cell: (row) => (
                    <span className="font-mono text-[11px]">
                      {shortId(row.sellerId)} · {shortId(row.orderId)}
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
