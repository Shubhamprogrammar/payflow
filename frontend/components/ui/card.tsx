import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

// a printed panel. "tone" tints the card stock with a riso colour.
const tints = {
  card: "bg-card",
  rose: "bg-rose-soft",
  cobalt: "bg-cobalt-soft",
  marigold: "bg-marigold-soft",
  mint: "bg-mint-soft",
  paper: "bg-paper-deep",
} as const;

export function Card({
  className,
  children,
  tone = "card",
}: {
  className?: string;
  children: ReactNode;
  tone?: keyof typeof tints;
}) {
  return (
    <div className={cn("border-ink shadow-print rounded-[3px] border-2", tints[tone], className)}>
      {children}
    </div>
  );
}

// header strip of a card: a title and optional actions
export function CardHeader({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "border-ink flex flex-wrap items-center justify-between gap-3 border-b-2 px-5 py-3",
        className,
      )}
    >
      <h2 className="font-display text-lg font-bold">{title}</h2>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

// label / value pairs, like the lines on a receipt
export function DetailList({
  items,
  className,
}: {
  items: readonly (readonly [ReactNode, ReactNode] | false | null | undefined)[];
  className?: string;
}) {
  return (
    <dl className={cn("divide-ink/15 divide-y divide-dashed text-sm", className)}>
      {items.filter(Boolean).map((item, index) => {
        const [label, value] = item as readonly [ReactNode, ReactNode];
        return (
          <div key={index} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-ink-soft font-mono text-xs tracking-wide uppercase">{label}</dt>
            <dd className="text-right font-medium break-all">{value}</dd>
          </div>
        );
      })}
    </dl>
  );
}
