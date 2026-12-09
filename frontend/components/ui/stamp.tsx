import { cn } from "@/lib/cn";
import { humanize } from "@/lib/format";

// rubber-stamp status labels. the colour comes from what the status means.

type Tone = "good" | "bad" | "wait" | "info" | "plain";

const GOOD = new Set([
  "PAID",
  "CAPTURED",
  "SUCCEEDED",
  "APPROVED",
  "ACTIVE",
  "PUBLISHED",
  "CONFIRMED",
  "COMPLETED",
  "PROCESSED",
  "SETTLED",
  "HEALTHY",
  "RESOLVED",
  "DONE",
  "OPEN_STORE",
  "ok",
  "up",
  "ready",
  "CREDIT",
]);
const BAD = new Set([
  "FAILED",
  "REJECTED",
  "SUSPENDED",
  "BLOCKED",
  "CANCELLED",
  "EXPIRED",
  "DEAD",
  "DOWN",
  "NO_SHOW",
  "REVERSED",
  "COMPLETED_WITH_FAILURES",
  "down",
  "warn",
]);
const WAIT = new Set([
  "PENDING",
  "PENDING_PAYMENT",
  "REQUESTED",
  "PROCESSING",
  "AUTHORIZED",
  "CREATED",
  "INITIATED",
  "CALCULATED",
  "RECEIVED",
  "HELD",
  "DEGRADED",
  "RUNNING",
  "OPEN",
  "DRAFT",
  "PARTIALLY_REFUNDED",
]);
const INFO = new Set(["REFUNDED", "ARCHIVED", "INACTIVE", "IGNORED", "RELEASED", "DEBIT"]);

export const stampTone = (status: string): Tone =>
  GOOD.has(status)
    ? "good"
    : BAD.has(status)
      ? "bad"
      : WAIT.has(status)
        ? "wait"
        : INFO.has(status)
          ? "info"
          : "plain";

const toneClass: Record<Tone, string> = {
  good: "text-mint border-mint",
  bad: "text-tomato border-tomato",
  wait: "text-[#a26a00] border-[#d99a00]",
  info: "text-cobalt border-cobalt",
  plain: "text-ink-soft border-ink-soft",
};

export function Stamp({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  // tilt each stamp a little, but the same way every render
  const tilt = (status.length % 3) - 1;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-[3px] border-2 border-double px-1.5 py-px font-mono text-[10px] leading-4 font-bold tracking-widest whitespace-nowrap uppercase",
        tilt < 0 ? "-rotate-2" : tilt > 0 ? "rotate-2" : "-rotate-1",
        toneClass[stampTone(status)],
        className,
      )}
    >
      {label ?? humanize(status)}
    </span>
  );
}
