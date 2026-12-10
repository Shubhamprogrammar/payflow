"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";

export interface Column<T> {
  readonly header: string;
  readonly cell: (row: T) => ReactNode;
  readonly align?: "left" | "right";
  readonly className?: string;
}

// a ledger-style table: mono headers, dashed rules, rows open on click
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  rowHref,
  empty,
}: {
  rows: readonly T[];
  columns: readonly Column<T>[];
  rowKey: (row: T) => string;
  rowHref?: (row: T) => string;
  empty?: ReactNode;
}) {
  const router = useRouter();
  if (rows.length === 0) return <>{empty}</>;
  return (
    <div className="border-ink bg-card shadow-print relative overflow-x-auto rounded-[3px] border-2">
      <table className="w-full min-w-[640px] border-collapse text-sm">
        <thead>
          <tr className="bg-ink text-card">
            {columns.map((column) => (
              <th
                key={column.header}
                scope="col"
                className={cn(
                  "px-4 py-2.5 font-mono text-[11px] font-bold tracking-widest uppercase",
                  column.align === "right" ? "text-right" : "text-left",
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const href = rowHref?.(row);
            return (
              <tr
                key={rowKey(row)}
                onClick={href ? () => router.push(href) : undefined}
                className={cn(
                  "border-ink/20 border-b border-dashed last:border-b-0",
                  href && "hover:bg-marigold-soft cursor-pointer",
                )}
              >
                {columns.map((column) => (
                  <td
                    key={column.header}
                    className={cn(
                      "px-4 py-3 align-middle",
                      column.align === "right" && "text-right tabular-nums",
                      column.className,
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
