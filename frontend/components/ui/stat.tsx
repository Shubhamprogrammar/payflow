import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

const tints = {
  rose: "bg-rose-soft",
  cobalt: "bg-cobalt-soft",
  marigold: "bg-marigold-soft",
  mint: "bg-mint-soft",
  card: "bg-card",
} as const;

// a big number on a price-tag shaped card
export function Stat({
  label,
  value,
  note,
  tone = "card",
  className,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: keyof typeof tints;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "border-ink shadow-print relative rounded-[3px] border-2 px-4 pt-3 pb-4",
        tints[tone],
        className,
      )}
    >
      <span
        aria-hidden
        className="border-ink bg-paper absolute top-3 right-3 size-2.5 rounded-full border-2"
      />
      <p className="font-mono text-[11px] font-bold tracking-widest uppercase">{label}</p>
      <p className="font-display mt-1 text-3xl leading-tight font-black tabular-nums">{value}</p>
      {note && <p className="text-ink-soft mt-1 text-xs">{note}</p>}
    </div>
  );
}

export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-4 sm:grid-cols-2 lg:grid-cols-4", className)}>{children}</div>
  );
}
