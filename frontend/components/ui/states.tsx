import type { ReactNode } from "react";
import { errorMessage, isApiClientError } from "@/lib/api-client";
import { cn } from "@/lib/cn";

// loading, empty and error states, drawn like notes pinned to the page

export function Loading({
  label = "Fetching from the press…",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center justify-center gap-3 py-14", className)} role="status">
      <span className="flex gap-1.5" aria-hidden>
        {["bg-rose", "bg-cobalt", "bg-marigold"].map((color, index) => (
          <span
            key={color}
            className={cn("border-ink size-3 animate-bounce rounded-full border-2", color)}
            style={{ animationDelay: `${index * 120}ms` }}
          />
        ))}
      </span>
      <span className="text-ink-soft font-mono text-xs tracking-wider uppercase">{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
  className,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "border-ink/40 flex flex-col items-center gap-3 rounded-[3px] border-2 border-dashed px-6 py-12 text-center",
        className,
      )}
    >
      <span aria-hidden className="font-display text-4xl">
        ✺
      </span>
      <p className="font-display text-xl font-bold">{title}</p>
      {children && <div className="text-ink-soft max-w-md text-sm">{children}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ error, className }: { error: unknown; className?: string }) {
  const requestId = isApiClientError(error) ? error.requestId : undefined;
  return (
    <div
      role="alert"
      className={cn(
        "bg-tomato-soft border-tomato flex flex-col gap-1 rounded-[3px] border-2 px-5 py-4 text-sm",
        className,
      )}
    >
      <p className="font-bold">Misprint! {errorMessage(error)}</p>
      {requestId && <p className="text-ink-soft font-mono text-xs">Request id {requestId}</p>}
    </div>
  );
}

// renders loading / error / content for one query
export function QueryState<T>({
  query,
  children,
  loadingLabel,
}: {
  query: { data: T | undefined; error: unknown; isPending: boolean };
  children: (data: T) => ReactNode;
  loadingLabel?: string;
}) {
  if (query.isPending) return <Loading label={loadingLabel} />;
  if (query.error || query.data === undefined) return <ErrorState error={query.error} />;
  return <>{children(query.data)}</>;
}
