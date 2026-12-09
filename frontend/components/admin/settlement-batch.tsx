"use client";

import type { PayoutSkip, SettlementStatus } from "@/types/api";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatMoney, humanize, shortId } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/http";
import { settlementsApi } from "@/services/admin";

export function SkippedList({ skipped }: { skipped: readonly PayoutSkip[] }) {
  if (skipped.length === 0) return <p className="text-ink-soft text-sm">Nobody was skipped.</p>;
  return (
    <ul className="divide-ink/20 divide-y divide-dashed text-sm">
      {skipped.map((skip) => (
        <li
          key={`${skip.sellerId}-${skip.currency}`}
          className="flex flex-wrap items-center justify-between gap-2 py-2"
        >
          <Link
            href={`/admin/settlements/sellers/${skip.sellerId}`}
            className="font-mono text-xs underline"
          >
            {shortId(skip.sellerId)}
          </Link>
          <Stamp status="PENDING" label={humanize(skip.reason)} />
          <span className="tabular-nums">{formatMoney(skip.availablePaise, skip.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

// what the next batch would pay, and the button that pays it
export function NextBatch() {
  const router = useRouter();
  const preview = useQuery({
    queryKey: ["admin", "settlements", "preview"],
    queryFn: settlementsApi.preview,
  });
  const [confirming, setConfirming] = useState(false);
  // the body is always {}, so one key per batch until it succeeds
  const keyRef = useRef<string | null>(null);
  const run = useAction((key: string) => settlementsApi.run(key), {
    success: (s) => `Batch started: ${s.transfers.length} transfers`,
    invalidate: [["admin", "settlements"]],
    onSuccess: (settlement) => {
      keyRef.current = null;
      setConfirming(false);
      router.push(`/admin/settlements/${settlement.id}`);
    },
  });

  return (
    <QueryState query={preview} loadingLabel="Counting what is owed…">
      {(data) => (
        <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <p className="font-mono text-[11px] font-bold tracking-widest uppercase">
                Cut-off {formatDateTime(data.cutoffAt)} · {data.transfers.length} payouts
              </p>
              <Button
                tone="rose"
                disabled={data.transfers.length === 0}
                onClick={() => setConfirming(true)}
              >
                Run settlement
              </Button>
            </div>
            <DataTable
              rows={data.transfers}
              rowKey={(row) => `${row.sellerId}-${row.currency}`}
              rowHref={(row) => `/admin/settlements/sellers/${row.sellerId}`}
              empty={<EmptyState title="Nothing to pay out right now" />}
              columns={[
                {
                  header: "Seller",
                  cell: (row) => <span className="font-mono text-xs">{row.sellerId}</span>,
                },
                { header: "Rail", cell: (row) => humanize(row.rail) },
                {
                  header: "Account",
                  cell: (row) => <span className="font-mono text-xs">{row.accountId ?? "—"}</span>,
                },
                {
                  header: "Amount",
                  align: "right",
                  cell: (row) => (
                    <span className="font-bold">{formatMoney(row.amountPaise, row.currency)}</span>
                  ),
                },
              ]}
            />
          </div>
          <Card tone="marigold">
            <CardHeader title="Skipped this time" />
            <div className="px-5 py-3">
              <SkippedList skipped={data.skipped} />
            </div>
          </Card>
          <Modal open={confirming} onClose={() => setConfirming(false)} title="Pay these sellers?">
            <p className="text-sm">
              Creates {data.transfers.length} transfers and sends them to the payout rail at once.
              The server recalculates everything; the amounts may differ slightly from this preview.
            </p>
            <div className="mt-5 flex gap-2">
              <Button
                tone="rose"
                busy={run.isPending}
                onClick={() => {
                  keyRef.current ??= newIdempotencyKey();
                  run.mutate(keyRef.current);
                }}
              >
                Yes, run it
              </Button>
              <Button tone="paper" onClick={() => setConfirming(false)}>
                Not yet
              </Button>
            </div>
          </Modal>
        </div>
      )}
    </QueryState>
  );
}

const SETTLEMENT_STATUSES: readonly SettlementStatus[] = [
  "PROCESSING",
  "COMPLETED",
  "COMPLETED_WITH_FAILURES",
];

export function SettlementHistory() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<SettlementStatus | "">("");
  const query = useQuery({
    queryKey: ["admin", "settlements", "list", page, status],
    queryFn: () => settlementsApi.list({ page, status: status || undefined }),
  });
  return (
    <>
      <div className="mb-5">
        <Chips
          options={SETTLEMENT_STATUSES}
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
              rowKey={(row) => row.id}
              rowHref={(row) => `/admin/settlements/${row.id}`}
              empty={<EmptyState title="No batches yet" />}
              columns={[
                {
                  header: "Started",
                  cell: (row) => <span className="text-xs">{formatDateTime(row.createdAt)}</span>,
                },
                { header: "Trigger", cell: (row) => humanize(row.trigger) },
                { header: "Status", cell: (row) => <Stamp status={row.status} /> },
                {
                  header: "Paid",
                  align: "right",
                  cell: (row) =>
                    row.totals.length === 0
                      ? "—"
                      : row.totals.map((t) => (
                          <p key={t.currency}>
                            {formatMoney(t.amountPaise, t.currency)}{" "}
                            <span className="text-ink-faint text-xs">×{t.transfers}</span>
                          </p>
                        )),
                },
                {
                  header: "Transfers",
                  cell: (row) => (
                    <span className="font-mono text-[11px]">
                      {Object.entries(row.counts)
                        .map(([s, n]) => `${humanize(s)} ${n}`)
                        .join(" · ") || "—"}
                    </span>
                  ),
                },
                { header: "Skipped", align: "right", cell: (row) => row.skipped.length },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}
