"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CURRENCIES, FilterBar, type FilterValues } from "@/components/admin/ledger-filter-bar";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, ErrorState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMoney, shortId } from "@/lib/format";
import { ledgerApi } from "@/services/admin";

export function TrialBalanceTab() {
  const [filters, setFilters] = useState<FilterValues>({ currency: "INR" });
  const currency = filters.currency ?? "INR";
  const query = useQuery({
    queryKey: ["admin", "ledger", "trial-balance", currency, filters.to],
    queryFn: () => ledgerApi.trialBalance(currency, filters.to),
  });
  return (
    <>
      <FilterBar
        fields={[
          {
            name: "currency",
            label: "Currency",
            type: "select",
            options: CURRENCIES,
            defaultValue: "INR",
          },
          { name: "to", label: "As of (excl.)", type: "date" },
        ]}
        onApply={(values) => setFilters({ currency: values.currency ?? "INR", to: values.to })}
      />
      <QueryState query={query}>
        {(tb) => (
          <div className="grid gap-6 lg:grid-cols-[1fr_220px]">
            <DataTable
              rows={tb.accounts}
              rowKey={(row) => row.code}
              empty={<EmptyState title="Nothing posted in this currency yet" />}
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
                  header: "Debits",
                  align: "right",
                  cell: (row) => formatMoney(row.debitsPaise, tb.currency),
                },
                {
                  header: "Credits",
                  align: "right",
                  cell: (row) => formatMoney(row.creditsPaise, tb.currency),
                },
                {
                  header: "Balance",
                  align: "right",
                  cell: (row) => (
                    <span className="font-bold">{formatMoney(row.balancePaise, tb.currency)}</span>
                  ),
                },
              ]}
            />
            <div className="space-y-4">
              <div
                className={cn(
                  "border-ink shadow-print grid aspect-square place-items-center rounded-full border-4 border-double text-center",
                  tb.balanced
                    ? "bg-mint-soft text-mint -rotate-6"
                    : "bg-tomato-soft text-tomato rotate-6",
                )}
              >
                <div>
                  <p className="font-display text-6xl font-black">{tb.balanced ? "✓" : "✗"}</p>
                  <p className="font-mono text-xs font-bold tracking-[0.25em] uppercase">
                    {tb.balanced ? "Balanced" : "Out of balance"}
                  </p>
                </div>
              </div>
              <DetailList
                items={[
                  ["Debits", formatMoney(tb.totalDebitsPaise, tb.currency)],
                  ["Credits", formatMoney(tb.totalCreditsPaise, tb.currency)],
                  ["As of", tb.asOf ? formatDateTime(tb.asOf) : "now"],
                ]}
              />
            </div>
          </div>
        )}
      </QueryState>
    </>
  );
}

export function CommissionsTab() {
  const [filters, setFilters] = useState<FilterValues>({ currency: "INR" });
  const query = useQuery({
    queryKey: ["admin", "ledger", "commissions", filters],
    queryFn: () =>
      ledgerApi.commissions({
        currency: filters.currency ?? "INR",
        sellerId: filters.sellerId,
        from: filters.from,
        to: filters.to,
      }),
  });
  return (
    <>
      <FilterBar
        fields={[
          {
            name: "currency",
            label: "Currency",
            type: "select",
            options: CURRENCIES,
            defaultValue: "INR",
          },
          { name: "sellerId", label: "Seller id" },
          { name: "from", label: "From", type: "date" },
          { name: "to", label: "To (excl.)", type: "date" },
        ]}
        onApply={(values) => setFilters({ ...values, currency: values.currency ?? "INR" })}
      />
      <QueryState query={query}>
        {(report) => (
          <>
            <DataTable
              rows={report.sellers}
              rowKey={(row) => row.sellerId}
              rowHref={(row) => `/admin/settlements/sellers/${row.sellerId}`}
              empty={<EmptyState title="No commission in this window" />}
              columns={[
                {
                  header: "Seller",
                  cell: (row) => <span className="font-mono text-xs">{row.sellerId}</span>,
                },
                {
                  header: "Charged",
                  align: "right",
                  cell: (row) => formatMoney(row.chargedPaise, report.currency),
                },
                {
                  header: "Reversed",
                  align: "right",
                  cell: (row) => formatMoney(row.reversedPaise, report.currency),
                },
                {
                  header: "Net",
                  align: "right",
                  cell: (row) => (
                    <span className="font-bold">{formatMoney(row.netPaise, report.currency)}</span>
                  ),
                },
              ]}
            />
            <p className="font-display mt-4 text-right text-2xl font-black">
              Net commission {formatMoney(report.totalNetPaise, report.currency)}
            </p>
          </>
        )}
      </QueryState>
    </>
  );
}

export function IntegrityTab() {
  const { user } = useAuth();
  const isSuper = user?.role === "SUPER_ADMIN";
  const integrity = useQuery({
    queryKey: ["admin", "ledger", "integrity"],
    queryFn: ledgerApi.integrity,
  });
  const [verifyRequested, setVerifyRequested] = useState(false);
  const verify = useQuery({
    queryKey: ["admin", "ledger", "verify-balances"],
    queryFn: ledgerApi.verifyBalances,
    enabled: verifyRequested,
  });
  const rebuild = useAction(() => ledgerApi.rebuildBalances(), {
    success: (r) => `Rebuilt ${r.rebuilt} balances, fixed ${r.mismatchesFixed}`,
    invalidate: [["admin", "ledger"]],
  });

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Integrity check">
          <Button
            tone="paper"
            size="sm"
            onClick={() => integrity.refetch()}
            busy={integrity.isFetching}
          >
            Re-check
          </Button>
        </CardHeader>
        <div className="p-5">
          <QueryState query={integrity}>
            {(report) => (
              <>
                <Stamp
                  status={report.ok ? "ok" : "warn"}
                  label={report.ok ? "Books are sound" : "Needs attention"}
                  className="mb-4 text-sm"
                />
                <DetailList
                  items={[
                    ["Unbalanced journals", report.unbalancedJournals.length],
                    ["Orphan entries", report.orphanEntries.length],
                    ["Seller balance mismatches", report.sellerBalanceMismatches.length],
                    [
                      "Currencies",
                      report.currencies
                        .map((c) => `${c.currency} ${c.balanced ? "✓" : "✗"}`)
                        .join(", ") || "—",
                    ],
                    ["Outbox pending", report.outbox.pending],
                    ["Outbox failing", report.outbox.failing],
                    ["Oldest pending", formatDateTime(report.outbox.oldestPendingAt)],
                  ]}
                />
              </>
            )}
          </QueryState>
        </div>
      </Card>

      <Card>
        <CardHeader title="Seller balances">
          <Button
            tone="cobalt"
            size="sm"
            busy={verify.isFetching}
            onClick={() => (verifyRequested ? verify.refetch() : setVerifyRequested(true))}
          >
            Verify against ledger
          </Button>
          {isSuper && (
            <Button
              tone="danger"
              size="sm"
              busy={rebuild.isPending}
              onClick={() => rebuild.mutate(undefined)}
            >
              Rebuild
            </Button>
          )}
        </CardHeader>
        <div className="p-5">
          {!verifyRequested ? (
            <p className="text-ink-soft text-sm">
              Compares each stored seller balance with the sum of its ledger lines.
              {isSuper && " Rebuild rewrites the stored balances from the ledger."}
            </p>
          ) : verify.isPending ? (
            <p className="text-ink-soft text-sm">Adding up every seller…</p>
          ) : verify.error ? (
            <ErrorState error={verify.error} />
          ) : verify.data ? (
            <>
              <p className="mb-3 text-sm font-semibold">
                Checked {verify.data.checked} balances · {verify.data.mismatches.length} mismatched
              </p>
              {verify.data.mismatches.length > 0 && (
                <ul className="space-y-2">
                  {verify.data.mismatches.map((m) => (
                    <li
                      key={`${m.sellerId}-${m.currency}`}
                      className="bg-tomato-soft border-tomato flex flex-wrap justify-between gap-2 rounded-[3px] border-2 px-3 py-2 text-sm"
                    >
                      <Link
                        href={`/admin/settlements/sellers/${m.sellerId}`}
                        className="font-mono text-xs underline"
                      >
                        {shortId(m.sellerId)}
                      </Link>
                      <span>
                        stored {formatMoney(m.storedPaise, m.currency)} · ledger{" "}
                        {formatMoney(m.ledgerPaise, m.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
