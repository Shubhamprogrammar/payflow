import type { ReactNode } from "react";

// big editorial headline with a small mono kicker above it
export function PageHeader({
  kicker,
  title,
  children,
  actions,
}: {
  kicker?: string;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {kicker && (
          <p className="bg-ink text-card mb-3 inline-block -rotate-1 px-2 py-0.5 font-mono text-[11px] font-bold tracking-[0.2em] uppercase">
            {kicker}
          </p>
        )}
        <h1 className="font-display text-4xl leading-[0.95] font-black tracking-tight sm:text-5xl">
          {title}
        </h1>
        {children && <div className="text-ink-soft mt-3 max-w-2xl text-sm">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
