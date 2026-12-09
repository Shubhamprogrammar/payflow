"use client";

import type { ServiceSlot } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState, QueryState } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { fetchSlots } from "@/services/catalog";

const DAYS = 7;

const dayKey = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));

/**
 * Pick a bookable slot of a service, a week at a time. Times are shown in the
 * service's time zone (the seller's), which is the zone the slots are cut in.
 */
export function SlotPicker({
  product,
  value,
  onChange,
}: {
  // product id or slug
  product: string;
  value: string | null;
  onChange: (slotStart: string) => void;
}) {
  const [week, setWeek] = useState(0);
  // "now" is fixed when the picker opens, so the query key stays stable
  const [openedAt] = useState(() => Date.now());
  const from = new Date(openedAt + week * DAYS * 86_400_000);
  const range = {
    from: from.toISOString(),
    to: new Date(from.getTime() + DAYS * 86_400_000).toISOString(),
  };

  const query = useQuery({
    queryKey: ["slots", product, range.from],
    queryFn: () => fetchSlots(product, range),
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Button tone="paper" size="sm" disabled={week === 0} onClick={() => setWeek(week - 1)}>
          ← Earlier
        </Button>
        <span className="font-mono text-[11px] font-bold tracking-wider uppercase">
          {week === 0 ? "Next 7 days" : `Week ${week + 1}`}
        </span>
        <Button tone="paper" size="sm" disabled={week >= 4} onClick={() => setWeek(week + 1)}>
          Later →
        </Button>
      </div>
      <QueryState query={query} loadingLabel="Reading the diary…">
        {(data) => {
          const open = data.slots.filter((slot) => slot.remaining > 0);
          if (open.length === 0) {
            return <EmptyState title="Fully booked this week">Try the next week.</EmptyState>;
          }
          const byDay = new Map<string, ServiceSlot[]>();
          for (const slot of open) {
            const key = dayKey(slot.start, data.timezone);
            byDay.set(key, [...(byDay.get(key) ?? []), slot]);
          }
          const dayLabel = new Intl.DateTimeFormat("en-IN", {
            timeZone: data.timezone,
            weekday: "short",
            day: "numeric",
            month: "short",
          });
          const time = new Intl.DateTimeFormat("en-IN", {
            timeZone: data.timezone,
            timeStyle: "short",
          });
          return (
            <div className="space-y-3">
              <p className="text-ink-faint font-mono text-[10px] tracking-wider uppercase">
                Times in {data.timezone} · {data.durationMinutes} min each
              </p>
              {[...byDay.entries()].map(([key, slots]) => (
                <div key={key}>
                  <p className="mb-1.5 text-sm font-bold">
                    {dayLabel.format(new Date(slots[0]!.start))}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {slots.map((slot) => (
                      <button
                        key={slot.start}
                        type="button"
                        aria-pressed={value === slot.start}
                        onClick={() => onChange(slot.start)}
                        className={cn(
                          "border-ink rounded-[3px] border-2 px-2.5 py-1 font-mono text-xs font-bold",
                          value === slot.start
                            ? "bg-rose shadow-print-sm -rotate-2"
                            : "bg-card hover:bg-rose-soft",
                        )}
                      >
                        {time.format(new Date(slot.start))}
                        {slot.capacity > 1 && (
                          <span className="ml-1 font-normal opacity-60">·{slot.remaining}</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}
