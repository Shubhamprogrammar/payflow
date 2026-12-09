import type { ReactNode } from "react";

// a strip of filters above a table, like the header of a ledger page
export function Toolbar({ children }: { children: ReactNode }) {
  return (
    <div className="bg-paper-deep border-ink mb-5 flex flex-wrap items-end gap-3 rounded-[3px] border-2 border-dashed p-3">
      {children}
    </div>
  );
}

export function ToolbarLabel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-mono text-[10px] font-bold tracking-widest uppercase">{label}</span>
      {children}
    </label>
  );
}

// small mono id that can be copied by selecting it
export function Mono({ children }: { children: ReactNode }) {
  return <span className="font-mono text-xs break-all select-all">{children}</span>;
}
