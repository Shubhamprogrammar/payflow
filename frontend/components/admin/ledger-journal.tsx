import type { LedgerJournal } from "@/types/api";
import Link from "next/link";
import type { ReactNode } from "react";
import { Stamp } from "@/components/ui/stamp";
import { formatDateTime, formatMoney, humanize, shortId } from "@/lib/format";

// one journal as a page torn from a double-entry ledger book
export function JournalSheet({
  journal,
  link = true,
  actions,
}: {
  journal: LedgerJournal;
  link?: boolean;
  actions?: ReactNode;
}) {
  return (
    <article className="border-ink bg-card shadow-print rounded-[3px] border-2">
      <header className="border-ink bg-rose-soft flex flex-wrap items-center justify-between gap-3 border-b-2 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Stamp status={journal.kind} className="bg-card" />
          {link ? (
            <Link
              href={`/admin/ledger/journals/${journal.id}`}
              className="font-display truncate font-bold underline-offset-4 hover:underline"
            >
              {journal.description}
            </Link>
          ) : (
            <p className="font-display truncate font-bold">{journal.description}</p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <p className="text-ink-soft font-mono text-[11px]">{formatDateTime(journal.postedAt)}</p>
          {actions}
        </div>
      </header>
      <div className="ruled overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-ink/40 border-b-2 border-double font-mono text-[10px] tracking-widest uppercase">
              <th className="px-4 py-2 text-left">Account</th>
              <th className="px-4 py-2 text-left">Seller · order</th>
              <th className="border-ink/30 border-l px-4 py-2 text-right">Debit</th>
              <th className="border-ink/30 border-l px-4 py-2 text-right">Credit</th>
            </tr>
          </thead>
          <tbody>
            {journal.lines.map((line) => (
              <tr key={line.id} className="h-9">
                <td
                  className={
                    line.side === "CREDIT"
                      ? "px-4 pl-10 font-mono text-xs"
                      : "px-4 font-mono text-xs"
                  }
                >
                  {line.accountCode}
                </td>
                <td className="text-ink-soft px-4 font-mono text-[11px]">
                  {shortId(line.sellerId)} · {shortId(line.orderId)}
                </td>
                <td className="border-ink/30 border-l px-4 text-right font-semibold tabular-nums">
                  {line.side === "DEBIT" ? formatMoney(line.amountPaise, line.currency) : ""}
                </td>
                <td className="border-ink/30 border-l px-4 text-right font-semibold tabular-nums">
                  {line.side === "CREDIT" ? formatMoney(line.amountPaise, line.currency) : ""}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-ink border-t-2 border-double font-bold">
              <td className="px-4 py-2 font-mono text-[10px] tracking-widest uppercase" colSpan={2}>
                Journal total
              </td>
              <td className="border-ink/30 border-l px-4 py-2 text-right tabular-nums">
                {formatMoney(journal.totalPaise, journal.currency)}
              </td>
              <td className="border-ink/30 border-l px-4 py-2 text-right tabular-nums">
                {formatMoney(journal.totalPaise, journal.currency)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <footer className="border-ink/30 text-ink-soft flex flex-wrap gap-x-5 gap-y-1 border-t border-dashed px-4 py-2 font-mono text-[10px] tracking-wide uppercase">
        <span>
          Source {humanize(journal.sourceType)} {shortId(journal.sourceId)}
        </span>
        <span>Key {journal.key}</span>
        {journal.reason && <span>Reason: {journal.reason}</span>}
        {journal.reversalOf && (
          <Link
            href={`/admin/ledger/journals/${journal.reversalOf}`}
            className="text-cobalt underline"
          >
            Reverses {shortId(journal.reversalOf)}
          </Link>
        )}
        {journal.reversedBy && (
          <Link
            href={`/admin/ledger/journals/${journal.reversedBy}`}
            className="text-tomato underline"
          >
            Reversed by {shortId(journal.reversedBy)}
          </Link>
        )}
      </footer>
    </article>
  );
}
