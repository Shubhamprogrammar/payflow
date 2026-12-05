import { cn } from "@/lib/cn";

export type StatusTone = "success" | "danger" | "warning" | "neutral";

const toneClasses: Record<StatusTone, { badge: string; dot: string }> = {
  success: { badge: "bg-success-50 text-success-600 ring-success-600/20", dot: "bg-success-600" },
  danger: { badge: "bg-danger-50 text-danger-600 ring-danger-600/20", dot: "bg-danger-600" },
  warning: { badge: "bg-warning-50 text-warning-600 ring-warning-600/20", dot: "bg-warning-600" },
  neutral: { badge: "bg-ink-100 text-ink-700 ring-ink-500/20", dot: "bg-ink-500" },
};

export function StatusBadge({ tone, children }: { tone: StatusTone; children: string }) {
  const classes = toneClasses[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
        classes.badge,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", classes.dot)} />
      {children}
    </span>
  );
}
