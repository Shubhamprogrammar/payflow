import { cn } from "@/lib/cn";
import { humanize } from "@/lib/format";

// a row of filter chips, like stickers on a notebook. "" means "all";
// pass allLabel={null} when one option must always be picked.
export function Chips<T extends string>({
  options,
  value,
  onChange,
  allLabel = "All",
  label,
}: {
  options: readonly T[];
  value: T | "";
  onChange: (value: T | "") => void;
  allLabel?: string | null;
  label?: (value: T) => string;
}) {
  const all: (T | "")[] = allLabel === null ? [...options] : ["", ...options];
  return (
    <div role="group" className="flex flex-wrap gap-2">
      {all.map((option) => {
        const active = option === value;
        return (
          <button
            key={option || "all"}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option)}
            className={cn(
              "border-ink rounded-full border-2 px-3 py-1 font-mono text-[11px] font-bold tracking-wider uppercase transition-transform",
              active ? "bg-ink text-card -rotate-2" : "bg-card hover:bg-marigold-soft",
            )}
          >
            {option ? (label ? label(option) : humanize(option)) : allLabel}
          </button>
        );
      })}
    </div>
  );
}
