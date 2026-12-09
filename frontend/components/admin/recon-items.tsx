"use client";

import type {
  ReconciliationIssue,
  ReconciliationItem,
  ReconciliationKind,
  RecordState,
} from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FilterBar, type FilterValues } from "@/components/admin/ledger-filter-bar";
import { Button } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { SelectField, TextArea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatMoney, humanize, shortId } from "@/lib/format";
import { reconciliationApi } from "@/services/admin";

const KINDS: readonly ReconciliationKind[] = ["PAYMENT", "REFUND", "TRANSFER", "SETTLEMENT"];
const ISSUES: readonly ReconciliationIssue[] = [
  "MISSING_INTERNAL",
  "MISSING_PROVIDER",
  "DUPLICATE",
  "AMOUNT_MISMATCH",
  "STATUS_MISMATCH",
  "DELAYED",
  "UNMATCHED_REFUND",
  "UNMATCHED_TRANSFER",
  "FEE_MISMATCH",
  "MISSING_JOURNAL",
];
const STATUSES = ["OPEN", "RESOLVED", "IGNORED"] as const;

function Side({
  title,
  id,
  amount,
  state,
  currency,
}: {
  title: string;
  id: string | null;
  amount: number | null;
  state: RecordState | null;
  currency: string | null;
}) {
  return (
    <div className="min-w-0 flex-1 px-4 py-3">
      <p className="font-mono text-[10px] font-bold tracking-widest uppercase">{title}</p>
      <p className="truncate font-mono text-xs">{id ?? "not found"}</p>
      <div className="mt-1 flex items-center gap-2">
        <span className="font-display text-lg font-bold">
          {amount === null ? "—" : formatMoney(amount, currency ?? "INR")}
        </span>
        {state && <Stamp status={state} />}
      </div>
    </div>
  );
}

function ItemCard({ item, onResolve }: { item: ReconciliationItem; onResolve: () => void }) {
  const reprocess = useAction(() => reconciliationApi.reprocess(item.id), {
    success: (r) => r.reprocessResult ?? "Reprocessed",
    invalidate: [["admin", "recon"]],
  });
  return (
    <li className="border-ink bg-card shadow-print-sm rounded-[3px] border-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Stamp status="FAILED" label={humanize(item.issue)} />
          <span className="font-mono text-xs font-bold uppercase">
            {humanize(item.kind)} · {item.provider}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Stamp status={item.status} />
          <span className="text-ink-faint font-mono text-[11px]">
            {formatDateTime(item.createdAt)}
          </span>
        </div>
      </div>
      <div className="border-ink/30 flex flex-col divide-dashed border-y border-dashed sm:flex-row sm:divide-x">
        <Side
          title="Our books"
          id={item.internalId}
          amount={item.internalAmountPaise}
          state={item.internalState}
          currency={item.currency}
        />
        <Side
          title="Provider says"
          id={item.providerId}
          amount={item.providerAmountPaise}
          state={item.providerState}
          currency={item.currency}
        />
      </div>
      <div className="space-y-2 px-4 py-3 text-sm">
        <p>{item.detail}</p>
        {item.providerFeePaise !== null && (
          <p className="text-ink-soft text-xs">
            Provider fee {formatMoney(item.providerFeePaise, item.currency ?? "INR")}
          </p>
        )}
        {item.reprocessResult && (
          <p className="bg-cobalt-soft rounded-[3px] px-2 py-1 text-xs">
            Reprocessed {formatDateTime(item.reprocessedAt)}: {item.reprocessResult}
          </p>
        )}
        {item.note && (
          <p className="text-xs">
            Note by {shortId(item.resolvedBy)} on {formatDateTime(item.resolvedAt)}: {item.note}
          </p>
        )}
        {item.status === "OPEN" && (
          <div className="flex gap-2 pt-1">
            <Button
              tone="cobalt"
              size="sm"
              busy={reprocess.isPending}
              onClick={() => reprocess.mutate(undefined)}
            >
              Reprocess
            </Button>
            <Button tone="paper" size="sm" onClick={onResolve}>
              Resolve / ignore
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}

export function ReconItems({ runId }: { runId?: string }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<(typeof STATUSES)[number] | "">("OPEN");
  const [filters, setFilters] = useState<FilterValues>({});
  const [resolving, setResolving] = useState<ReconciliationItem | null>(null);
  const query = useQuery({
    queryKey: ["admin", "recon", "items", page, status, filters, runId],
    queryFn: () =>
      reconciliationApi.items({
        page,
        limit: 10,
        status: status || undefined,
        runId: filters.runId ?? runId,
        kind: filters.kind,
        issue: filters.issue,
        provider: filters.provider,
      }),
  });
  const resolve = useAction(
    (body: { status: "RESOLVED" | "IGNORED"; note: string }) =>
      reconciliationApi.resolve(resolving?.id ?? "", body),
    {
      success: "Item closed",
      invalidate: [["admin", "recon"]],
      onSuccess: () => setResolving(null),
    },
  );

  return (
    <>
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
      <FilterBar
        key={runId ?? "all"}
        fields={[
          { name: "runId", label: "Run id", defaultValue: runId },
          { name: "kind", label: "Kind", type: "select", options: KINDS },
          { name: "issue", label: "Issue", type: "select", options: ISSUES },
          { name: "provider", label: "Provider", placeholder: "RAZORPAY" },
        ]}
        onApply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      <QueryState query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="Nothing out of place">No items match these filters.</EmptyState>
          ) : (
            <>
              <ul className="space-y-4">
                {data.items.map((item) => (
                  <ItemCard key={item.id} item={item} onResolve={() => setResolving(item)} />
                ))}
              </ul>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>
      <Modal open={Boolean(resolving)} onClose={() => setResolving(null)} title="Close this item">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            resolve.mutate({
              status: form.get("status") === "IGNORED" ? "IGNORED" : "RESOLVED",
              note: String(form.get("note") ?? ""),
            });
          }}
        >
          <SelectField
            label="Outcome"
            name="status"
            options={[
              { value: "RESOLVED", label: "Resolved: fixed by hand" },
              { value: "IGNORED", label: "Ignored: not a real problem" },
            ]}
          />
          <TextArea label="Note" name="note" required minLength={5} maxLength={500} />
          <Button type="submit" tone="ink" busy={resolve.isPending}>
            Close item
          </Button>
        </form>
      </Modal>
    </>
  );
}
