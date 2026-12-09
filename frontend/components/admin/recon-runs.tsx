"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDate, formatDateTime, humanize } from "@/lib/format";
import { reconciliationApi } from "@/services/admin";

const day = 86_400_000;
const dateInput = (time: number) => new Date(time).toISOString().slice(0, 10);

// start a run over a window of at most 31 days. the api answers when it is done.
export function StartRun() {
  const [today] = useState(() => Date.now());
  const run = useAction(reconciliationApi.run, {
    success: (r) =>
      `Run finished: ${Object.values(r.issues).reduce((a, b) => a + (b ?? 0), 0)} issues`,
    invalidate: [["admin", "recon"]],
  });

  return (
    <Card tone="cobalt">
      <CardHeader title="Run a reconciliation" />
      <form
        className="flex flex-wrap items-end gap-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          run.mutate({
            from: new Date(String(data.get("from"))).toISOString(),
            to: new Date(String(data.get("to"))).toISOString(),
          });
        }}
      >
        <TextField
          label="From"
          name="from"
          type="date"
          required
          defaultValue={dateInput(today - day)}
        />
        <TextField
          label="To (excl.)"
          name="to"
          type="date"
          required
          defaultValue={dateInput(today + day)}
        />
        <Button type="submit" tone="ink" busy={run.isPending}>
          {run.isPending ? "Comparing with providers…" : "Start run"}
        </Button>
        <p className="text-ink-soft w-full text-xs">
          At most 31 days. The run compares payments, refunds, transfers and settlements with each
          provider and only answers when it has finished.
        </p>
      </form>
    </Card>
  );
}

export function RunsList({ onOpenRun }: { onOpenRun: (runId: string) => void }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["admin", "recon", "runs", page],
    queryFn: () => reconciliationApi.runs({ page, limit: 10 }),
  });
  return (
    <QueryState query={query}>
      {(data) =>
        data.items.length === 0 ? (
          <EmptyState title="No runs yet" />
        ) : (
          <>
            <ul className="space-y-4">
              {data.items.map((run) => {
                const issues = Object.entries(run.issues).filter(([, n]) => (n ?? 0) > 0);
                return (
                  <li
                    key={run.id}
                    className="border-ink bg-card shadow-print-sm rounded-[3px] border-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <p className="font-display text-lg font-bold">
                          {formatDate(run.from)} → {formatDate(run.to)}
                        </p>
                        <p className="text-ink-soft font-mono text-[11px] uppercase">
                          {humanize(run.trigger)} · started {formatDateTime(run.startedAt)}
                          {run.finishedAt && ` · finished ${formatDateTime(run.finishedAt)}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <Stamp status={run.status} />
                        <Button tone="paper" size="sm" onClick={() => onOpenRun(run.id)}>
                          Items →
                        </Button>
                      </div>
                    </div>
                    <div className="border-ink/30 grid gap-4 border-t border-dashed px-4 py-3 text-sm sm:grid-cols-2">
                      <div>
                        <p className="font-mono text-[10px] font-bold tracking-widest uppercase">
                          Checked
                        </p>
                        <p className="font-mono text-xs">
                          {Object.entries(run.checked)
                            .map(([kind, n]) => `${humanize(kind)} ${n}`)
                            .join(" · ") || "—"}
                        </p>
                      </div>
                      <div>
                        <p className="font-mono text-[10px] font-bold tracking-widest uppercase">
                          Issues
                        </p>
                        {issues.length === 0 ? (
                          <p className="text-mint text-xs font-bold">All matched</p>
                        ) : (
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {issues.map(([issue, n]) => (
                              <Stamp
                                key={issue}
                                status="FAILED"
                                label={`${humanize(issue)} ${n}`}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    {run.errors.length > 0 && (
                      <div className="bg-marigold-soft border-ink/30 border-t border-dashed px-4 py-2 text-xs">
                        <p className="font-bold">Partial run: some things could not be checked.</p>
                        <ul className="mt-1 list-disc pl-5">
                          {run.errors.map((error) => (
                            <li key={error}>{error}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )
      }
    </QueryState>
  );
}

// the run whose mismatches are on screen
export function RunBanner({ runId, onClear }: { runId: string; onClear: () => void }) {
  const query = useQuery({
    queryKey: ["admin", "recon", "run", runId],
    queryFn: () => reconciliationApi.getRun(runId),
  });
  return (
    <QueryState query={query}>
      {(run) => (
        <div className="border-ink bg-cobalt-soft mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[3px] border-2 px-4 py-3">
          <div>
            <p className="font-display text-lg font-bold">
              Run {formatDate(run.from)} → {formatDate(run.to)}
            </p>
            <p className="text-ink-soft font-mono text-[11px] uppercase">
              {humanize(run.trigger)} · started {formatDateTime(run.startedAt)} ·{" "}
              {Object.values(run.checked).reduce((a, b) => a + (b ?? 0), 0)} checked ·{" "}
              {Object.values(run.issues).reduce((a, b) => a + (b ?? 0), 0)} issues
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Stamp status={run.status} />
            <Button tone="paper" size="sm" onClick={onClear}>
              Show all runs
            </Button>
          </div>
        </div>
      )}
    </QueryState>
  );
}
