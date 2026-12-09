import type { SystemStatus } from "@/types/api";
import Link from "next/link";
import { Card, CardHeader } from "@/components/ui/card";
import { Stamp } from "@/components/ui/stamp";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime, humanize, timeAgo } from "@/lib/format";
import type { LedgerIntegrity } from "@/services/admin";

// the operations checks: one tidy tile each, number on the left, meaning on the right
export function SystemChecks({ status }: { status: SystemStatus }) {
  const warnings = status.checks.filter((check) => check.status === "warn").length;
  return (
    <Card>
      <CardHeader title="Health checks">
        <span className="text-ink-faint font-mono text-[10px] tracking-wider uppercase">
          checked {timeAgo(status.checkedAt)}
        </span>
        <Stamp
          status={status.status}
          label={warnings ? `${warnings} warning${warnings > 1 ? "s" : ""}` : "All good"}
        />
      </CardHeader>
      <ul className="grid gap-3 p-4 sm:grid-cols-2 2xl:grid-cols-3">
        {status.checks.map((check) => {
          const warn = check.status === "warn";
          return (
            <li
              key={check.name}
              className={cn(
                "flex items-start gap-3 rounded-[3px] border-2 px-3 py-2.5",
                warn ? "border-tomato bg-tomato-soft" : "border-ink/15 bg-paper",
              )}
            >
              <span
                className={cn(
                  "border-ink font-display grid h-9 min-w-9 shrink-0 place-items-center rounded-full border-2 px-1.5 text-base font-black tabular-nums",
                  warn ? "bg-tomato text-card" : "bg-mint-soft",
                )}
              >
                {check.value}
              </span>
              <div className="min-w-0">
                <p className="font-mono text-[11px] leading-tight font-bold tracking-wide uppercase">
                  {humanize(check.name)}
                </p>
                <p className="text-ink-soft mt-0.5 text-xs leading-snug">{check.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// a count that only draws attention when it is not zero
function Count({ value, bad }: { value: number; bad?: boolean }) {
  return (
    <span
      className={cn(
        "tabular-nums",
        value === 0 ? "text-ink-faint" : bad ? "text-tomato font-black" : "font-bold",
      )}
    >
      {value}
    </span>
  );
}

export function QueueTable({ status }: { status: SystemStatus }) {
  return (
    <Card className="flex flex-col">
      <CardHeader title="Job queues">
        <span className="text-ink-faint font-mono text-[10px] tracking-wider uppercase">
          {status.queues.length} queues
        </span>
      </CardHeader>
      <div className="flex-1 overflow-x-auto">
        <table className="w-full min-w-[440px] text-sm">
          <thead>
            <tr className="bg-paper-deep border-ink/15 border-b font-mono text-[10px] tracking-widest uppercase">
              <th className="px-4 py-2 text-left">Queue</th>
              <th className="px-3 py-2 text-right">Waiting</th>
              <th className="px-3 py-2 text-right">Active</th>
              <th className="px-3 py-2 text-right">Delayed</th>
              <th className="px-4 py-2 text-right">Failed</th>
            </tr>
          </thead>
          <tbody>
            {status.queues.map((queue) => (
              <tr key={queue.name} className="border-ink/10 border-b border-dashed last:border-0">
                <td className="px-4 py-2.5">
                  <span className="flex items-center gap-2 font-mono text-xs whitespace-nowrap">
                    <span
                      aria-hidden
                      className={cn(
                        "border-ink size-2.5 rounded-full border",
                        queue.failed > 0 ? "bg-tomato" : queue.active > 0 ? "bg-cobalt" : "bg-mint",
                      )}
                    />
                    {queue.name}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Count value={queue.waiting} />
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Count value={queue.active} />
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Count value={queue.delayed} />
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Count value={queue.failed} bad />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-ink/15 bg-paper flex flex-wrap justify-between gap-2 border-t-2 border-dashed px-4 py-2.5 text-xs">
        <span className="font-mono text-[10px] tracking-wider uppercase">Last reconciliation</span>
        {status.lastReconciliation ? (
          <Link href="/admin/reconciliation" className="font-semibold underline underline-offset-2">
            {formatDate(status.lastReconciliation.from)} →{" "}
            {formatDate(status.lastReconciliation.to)}, finished{" "}
            {formatDateTime(status.lastReconciliation.finishedAt)}
          </Link>
        ) : (
          <Link href="/admin/reconciliation" className="text-tomato font-semibold underline">
            Never run: start one →
          </Link>
        )}
      </p>
    </Card>
  );
}

// the ledger's health at a glance: every number should be zero
export function BooksCard({ report }: { report: LedgerIntegrity }) {
  const rows = [
    { label: "Unbalanced journals", value: report.unbalancedJournals.length },
    { label: "Orphan entries", value: report.orphanEntries.length },
    { label: "Seller balance gaps", value: report.sellerBalanceMismatches.length },
    { label: "Outbox failing", value: report.outbox.failing },
  ];
  return (
    <Card tone={report.ok ? "mint" : "rose"} className="flex flex-col">
      <CardHeader title="The books">
        <Stamp status={report.ok ? "ok" : "warn"} label={report.ok ? "Balanced" : "Check"} />
      </CardHeader>
      <ul className="grid flex-1 grid-cols-2 gap-px bg-ink/15">
        {rows.map((row) => (
          <li
            key={row.label}
            className={cn(
              "flex flex-col justify-center px-4 py-3",
              report.ok ? "bg-mint-soft" : "bg-rose-soft",
            )}
          >
            <p
              className={cn(
                "font-display text-3xl leading-none font-black tabular-nums",
                row.value > 0 && "text-tomato",
              )}
            >
              {row.value}
            </p>
            <p className="mt-1 font-mono text-[10px] leading-tight tracking-wider uppercase">
              {row.label}
            </p>
          </li>
        ))}
      </ul>
      <div className="border-ink flex items-center justify-between gap-2 border-t-2 px-4 py-2.5 text-xs">
        <span className="text-ink-soft">
          {report.currencies.length
            ? report.currencies.map((c) => `${c.currency} ${c.balanced ? "✓" : "✗"}`).join(" · ")
            : "No entries yet"}
        </span>
        <Link href="/admin/ledger" className="font-bold underline underline-offset-4">
          Open the ledger →
        </Link>
      </div>
    </Card>
  );
}
