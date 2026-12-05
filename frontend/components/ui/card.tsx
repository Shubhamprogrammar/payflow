import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("border-ink-200 rounded-xl border bg-white shadow-xs", className)}>
      {children}
    </div>
  );
}
