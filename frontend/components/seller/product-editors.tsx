"use client";

import type { ServiceDetails } from "@/types/api";
import { Button } from "@/components/ui/button";
import { BareInput, BareSelect, TextField } from "@/components/ui/field";
import { fromPaise, toPaise } from "@/lib/format";
import type { VariantInput } from "@/services/seller";

// plain-text drafts of the type-specific parts of a product, and their request bodies

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));
const paiseOrNull = (value: string) => (value.trim() === "" ? null : toPaise(value));

// "Size: M, Colour: Red" ⇄ [{ name, value }]
export const parseOptions = (text: string) =>
  text
    .split(",")
    .map((pair) => pair.split(":").map((part) => part.trim()))
    .filter((parts): parts is [string, string] => parts.length === 2 && !!parts[0] && !!parts[1])
    .map(([name, value]) => ({ name, value }));

export const formatOptions = (options: readonly { name: string; value: string }[]) =>
  options.map((option) => `${option.name}: ${option.value}`).join(", ");

// ---------- variants ----------

export interface VariantDraft {
  sku: string;
  title: string;
  options: string;
  price: string;
  compareAt: string;
  weight: string;
  stock: string;
}

export const emptyVariant = (): VariantDraft => ({
  sku: "",
  title: "Standard",
  options: "",
  price: "",
  compareAt: "",
  weight: "",
  stock: "0",
});

export const toVariantInput = (draft: VariantDraft): VariantInput => ({
  sku: draft.sku.trim().toUpperCase(),
  title: draft.title.trim(),
  options: parseOptions(draft.options),
  pricePaise: toPaise(draft.price),
  compareAtPricePaise: paiseOrNull(draft.compareAt),
  weightGrams: numberOrNull(draft.weight),
  stock: Number(draft.stock || 0),
});

const variantColumns: { key: keyof VariantDraft; label: string; type?: string; width: string }[] = [
  { key: "sku", label: "SKU", width: "w-28" },
  { key: "title", label: "Title", width: "w-32" },
  { key: "options", label: "Options (Size: M, …)", width: "w-44" },
  { key: "price", label: "Price ₹", type: "number", width: "w-24" },
  { key: "compareAt", label: "Was ₹", type: "number", width: "w-24" },
  { key: "weight", label: "Grams", type: "number", width: "w-20" },
  { key: "stock", label: "Stock", type: "number", width: "w-20" },
];

// a row per variant, like a stock sheet
export function VariantsEditor({
  value,
  onChange,
}: {
  value: VariantDraft[];
  onChange: (rows: VariantDraft[]) => void;
}) {
  const set = (index: number, key: keyof VariantDraft, text: string) =>
    onChange(value.map((row, i) => (i === index ? { ...row, [key]: text } : row)));

  return (
    <div className="space-y-3">
      {/* relative: keeps the sr-only header inside the scroll box */}
      <div className="relative overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr>
              {variantColumns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className="px-1 pb-1 text-left font-mono text-[10px] tracking-wider uppercase"
                >
                  {column.label}
                </th>
              ))}
              <th className="sr-only">Remove</th>
            </tr>
          </thead>
          <tbody>
            {value.map((row, index) => (
              <tr key={index}>
                {variantColumns.map((column) => (
                  <td key={column.key} className="p-1">
                    <BareInput
                      aria-label={`${column.label}, variant ${index + 1}`}
                      type={column.type ?? "text"}
                      step={column.key === "price" || column.key === "compareAt" ? "0.01" : "1"}
                      min={column.type ? 0 : undefined}
                      required={
                        column.key === "sku" || column.key === "title" || column.key === "price"
                      }
                      value={row[column.key]}
                      onChange={(event) => set(index, column.key, event.target.value)}
                      className={column.width}
                    />
                  </td>
                ))}
                <td className="p-1">
                  <Button
                    tone="ghost"
                    size="sm"
                    aria-label={`Remove variant ${index + 1}`}
                    disabled={value.length === 1}
                    onClick={() => onChange(value.filter((_, i) => i !== index))}
                  >
                    ✕
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button
        tone="paper"
        size="sm"
        disabled={value.length >= 50}
        onClick={() => onChange([...value, emptyVariant()])}
      >
        + Another variant
      </Button>
    </div>
  );
}

// ---------- shipping ----------

export interface ShippingDraft {
  charge: string;
  processingDays: string;
  weight: string;
  length: string;
  width: string;
  height: string;
}

export const emptyShipping = (): ShippingDraft => ({
  charge: "0",
  processingDays: "2",
  weight: "",
  length: "",
  width: "",
  height: "",
});

export const toShippingInput = (draft: ShippingDraft) => ({
  chargePaise: toPaise(draft.charge || 0),
  processingDays: Number(draft.processingDays || 0),
  weightGrams: numberOrNull(draft.weight),
  lengthCm: numberOrNull(draft.length),
  widthCm: numberOrNull(draft.width),
  heightCm: numberOrNull(draft.height),
});

export function ShippingEditor({
  value,
  onChange,
}: {
  value: ShippingDraft;
  onChange: (value: ShippingDraft) => void;
}) {
  const field = (key: keyof ShippingDraft, label: string, step = "1") => (
    <TextField
      label={label}
      type="number"
      min={0}
      step={step}
      value={value[key]}
      onChange={(event) => onChange({ ...value, [key]: event.target.value })}
    />
  );
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {field("charge", "Flat shipping ₹", "0.01")}
      {field("processingDays", "Days to dispatch")}
      {field("weight", "Parcel weight (g)")}
      {field("length", "Length (cm)")}
      {field("width", "Width (cm)")}
      {field("height", "Height (cm)")}
    </div>
  );
}

// ---------- service availability ----------

export interface AvailabilityDraft {
  timezone: string;
  weekly: { day: number; start: string; end: string }[];
  durationMinutes: string;
  bufferMinutes: string;
  capacity: string;
  bookingWindowDays: string;
  minNoticeMinutes: string;
  blockedDates: string;
}

export const emptyAvailability = (timezone: string): AvailabilityDraft => ({
  timezone,
  weekly: [1, 2, 3, 4, 5].map((day) => ({ day, start: "10:00", end: "17:00" })),
  durationMinutes: "60",
  bufferMinutes: "0",
  capacity: "1",
  bookingWindowDays: "60",
  minNoticeMinutes: "60",
  blockedDates: "",
});

export const availabilityFromService = (service: ServiceDetails): AvailabilityDraft => ({
  timezone: service.timezone,
  weekly: service.weekly.map((window) => ({ ...window })),
  durationMinutes: String(service.durationMinutes),
  bufferMinutes: String(service.bufferMinutes),
  capacity: String(service.capacity),
  bookingWindowDays: String(service.bookingWindowDays),
  minNoticeMinutes: String(service.minNoticeMinutes),
  blockedDates: service.blockedDates.join(", "),
});

export const toAvailabilityInput = (draft: AvailabilityDraft) => ({
  timezone: draft.timezone.trim(),
  weekly: draft.weekly,
  durationMinutes: Number(draft.durationMinutes),
  bufferMinutes: Number(draft.bufferMinutes || 0),
  capacity: Number(draft.capacity || 1),
  bookingWindowDays: Number(draft.bookingWindowDays || 60),
  minNoticeMinutes: Number(draft.minNoticeMinutes || 0),
  blockedDates: draft.blockedDates
    .split(/[\s,]+/)
    .map((date) => date.trim())
    .filter(Boolean),
});

export function AvailabilityEditor({
  value,
  onChange,
}: {
  value: AvailabilityDraft;
  onChange: (value: AvailabilityDraft) => void;
}) {
  const setWindow = (index: number, patch: Partial<AvailabilityDraft["weekly"][number]>) =>
    onChange({
      ...value,
      weekly: value.weekly.map((window, i) => (i === index ? { ...window, ...patch } : window)),
    });
  const number = (key: keyof AvailabilityDraft, label: string, hint?: string) => (
    <TextField
      label={label}
      hint={hint}
      type="number"
      min={0}
      value={value[key] as string}
      onChange={(event) => onChange({ ...value, [key]: event.target.value })}
    />
  );

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 font-mono text-[11px] font-bold tracking-widest uppercase">
          Weekly opening hours
        </p>
        <ul className="space-y-2">
          {value.weekly.map((window, index) => (
            <li key={index} className="flex flex-wrap items-center gap-2">
              <BareSelect
                aria-label={`Day, window ${index + 1}`}
                value={String(window.day)}
                onChange={(event) => setWindow(index, { day: Number(event.target.value) })}
                options={DAY_NAMES.map((name, day) => ({ value: String(day), label: name }))}
              />
              <BareInput
                aria-label={`Opens, window ${index + 1}`}
                type="time"
                value={window.start}
                onChange={(event) => setWindow(index, { start: event.target.value })}
                className="w-32"
              />
              <span aria-hidden>→</span>
              <BareInput
                aria-label={`Closes, window ${index + 1}`}
                type="time"
                value={window.end}
                onChange={(event) => setWindow(index, { end: event.target.value })}
                className="w-32"
              />
              <Button
                tone="ghost"
                size="sm"
                aria-label={`Remove window ${index + 1}`}
                disabled={value.weekly.length === 1}
                onClick={() =>
                  onChange({ ...value, weekly: value.weekly.filter((_, i) => i !== index) })
                }
              >
                ✕
              </Button>
            </li>
          ))}
        </ul>
        <Button
          tone="paper"
          size="sm"
          className="mt-2"
          disabled={value.weekly.length >= 50}
          onClick={() =>
            onChange({
              ...value,
              weekly: [...value.weekly, { day: 6, start: "10:00", end: "14:00" }],
            })
          }
        >
          + Add hours
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          label="Time zone"
          value={value.timezone}
          required
          hint="IANA name, like Asia/Kolkata"
          onChange={(event) => onChange({ ...value, timezone: event.target.value })}
        />
        {number("durationMinutes", "Session (min)", "5 to 480")}
        {number("bufferMinutes", "Break between (min)")}
        {number("capacity", "People per slot")}
        {number("bookingWindowDays", "Book up to (days ahead)")}
        {number("minNoticeMinutes", "Minimum notice (min)")}
      </div>
      <TextField
        label="Closed on (dates)"
        value={value.blockedDates}
        placeholder="2026-12-25, 2027-01-01"
        hint="YYYY-MM-DD, separated by commas"
        onChange={(event) => onChange({ ...value, blockedDates: event.target.value })}
      />
    </div>
  );
}

export const priceDraft = (paise: number | null | undefined) => fromPaise(paise);
