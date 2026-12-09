import type { AdminPayment } from "@/types/api";
import { Mono } from "@/components/admin/toolbar";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMoney, humanize } from "@/lib/format";

// every try the customer made, as a vertical timeline of slips
export function PaymentAttempts({ attempts }: { attempts: AdminPayment["attempts"] }) {
  if (attempts.length === 0) {
    return (
      <EmptyState title="No attempts yet">The customer never reached the provider.</EmptyState>
    );
  }
  return (
    <ol className="border-ink relative ml-3 space-y-5 border-l-2 border-dashed pl-6">
      {attempts.map((attempt, index) => (
        <li key={attempt.id} className="relative">
          <span
            aria-hidden
            className={cn(
              "border-ink absolute top-3 -left-[33px] size-4 rounded-full border-2",
              attempt.status === "CAPTURED"
                ? "bg-mint"
                : attempt.status === "FAILED"
                  ? "bg-tomato"
                  : "bg-marigold",
            )}
          />
          <div
            className={cn(
              "border-ink bg-card shadow-print-sm rounded-[3px] border-2 p-4",
              attempt.refundRequired && "bg-tomato-soft",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-xs font-bold">
                #{index + 1} · {attempt.provider}
                {attempt.method && ` · ${humanize(attempt.method)}`}
              </p>
              <div className="flex gap-1.5">
                {attempt.refundRequired && <Stamp status="FAILED" label="Refund required" />}
                <Stamp status={attempt.status} />
              </div>
            </div>
            <p className="font-display mt-1 text-xl font-black">
              {formatMoney(attempt.amountPaise, attempt.currency)}
            </p>
            {(attempt.errorCode || attempt.errorDescription) && (
              <p className="text-tomato mt-1 text-sm font-semibold">
                {attempt.errorCode && <span className="font-mono">{attempt.errorCode}: </span>}
                {attempt.errorDescription}
              </p>
            )}
            {attempt.notCapturedReason && (
              <p className="mt-1 text-sm">
                Not captured: <strong>{humanize(attempt.notCapturedReason)}</strong>
              </p>
            )}
            <div className="text-ink-soft mt-2 grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
              <span>
                payment <Mono>{attempt.providerPaymentId}</Mono>
              </span>
              <span>
                order <Mono>{attempt.providerOrderId ?? "—"}</Mono>
              </span>
              <span>tried {formatDateTime(attempt.createdAt)}</span>
              <span>synced {formatDateTime(attempt.lastSyncedAt)}</span>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
