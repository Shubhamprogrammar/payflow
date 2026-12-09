"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { BareInput, BareSelect } from "@/components/ui/field";
import { cn } from "@/lib/cn";

export interface FilterField {
  readonly name: string;
  readonly label: string;
  readonly type?: "text" | "date" | "select";
  readonly options?: readonly string[];
  readonly placeholder?: string;
  readonly defaultValue?: string;
}

export type FilterValues = Record<string, string | undefined>;

// a strip of filters that applies on submit. date fields come back as iso strings.
export function FilterBar({
  fields,
  onApply,
  children,
  className,
}: {
  fields: readonly FilterField[];
  onApply: (values: FilterValues) => void;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <form
      className={cn(
        "bg-paper-deep border-ink/40 mb-5 flex flex-wrap items-end gap-3 rounded-[3px] border-2 border-dashed p-3",
        className,
      )}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const values: FilterValues = {};
        for (const field of fields) {
          const raw = String(data.get(field.name) ?? "").trim();
          if (!raw) continue;
          values[field.name] = field.type === "date" ? new Date(raw).toISOString() : raw;
        }
        onApply(values);
      }}
      onReset={() => onApply({})}
    >
      {fields.map((field) => (
        <label key={field.name} className="flex flex-col gap-1">
          <span className="font-mono text-[10px] font-bold tracking-widest uppercase">
            {field.label}
          </span>
          {field.type === "select" ? (
            <BareSelect
              name={field.name}
              defaultValue={field.defaultValue ?? ""}
              className="py-1.5"
              options={[
                { value: "", label: "Any" },
                ...(field.options ?? []).map((option) => ({ value: option, label: option })),
              ]}
            />
          ) : (
            <BareInput
              name={field.name}
              type={field.type === "date" ? "date" : "text"}
              placeholder={field.placeholder}
              defaultValue={field.defaultValue}
              className="w-40 py-1.5"
            />
          )}
        </label>
      ))}
      <div className="flex gap-2">
        <Button type="submit" tone="ink" size="sm">
          Apply
        </Button>
        <Button type="reset" tone="paper" size="sm">
          Clear
        </Button>
      </div>
      {children}
    </form>
  );
}

// tabs drawn as index cards along the top of a ledger
export function LedgerTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly { readonly value: T; readonly label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="tablist" className="border-ink mb-6 flex flex-wrap gap-1 border-b-2">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={tab.value === value}
          onClick={() => onChange(tab.value)}
          className={cn(
            "border-ink -mb-0.5 rounded-t-[6px] border-2 px-3 py-1.5 font-mono text-[11px] font-bold tracking-wider uppercase",
            tab.value === value
              ? "bg-rose border-b-rose"
              : "bg-card hover:bg-rose-soft translate-y-0.5",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export const CURRENCIES = ["INR", "USD"] as const;
