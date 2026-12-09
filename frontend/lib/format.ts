// display helpers. money is integer paise from the server; this only formats it.

const moneyFormatters = new Map<string, Intl.NumberFormat>();

export const formatMoney = (paise: number | null | undefined, currency = "INR"): string => {
  if (paise === null || paise === undefined) return "—";
  let formatter = moneyFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    });
    moneyFormatters.set(currency, formatter);
  }
  return formatter.format(paise / 100);
};

// rupees typed by a person → paise for a request body
export const toPaise = (value: string | number): number => Math.round(Number(value) * 100);
export const fromPaise = (paise: number | null | undefined): string =>
  paise === null || paise === undefined ? "" : (paise / 100).toFixed(2);

export const formatBps = (bps: number | null | undefined): string =>
  bps === null || bps === undefined ? "—" : `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

const dateFormatter = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});
const timeFormatter = new Intl.DateTimeFormat("en-IN", { timeStyle: "short" });

export const formatDate = (iso: string | null | undefined) =>
  iso ? dateFormatter.format(new Date(iso)) : "—";
export const formatDateTime = (iso: string | null | undefined) =>
  iso ? dateTimeFormatter.format(new Date(iso)) : "—";
export const formatTime = (iso: string | null | undefined) =>
  iso ? timeFormatter.format(new Date(iso)) : "—";

export const formatBytes = (bytes: number | null | undefined) => {
  if (!bytes) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
};

// "PARTIALLY_REFUNDED" → "Partially refunded"
export const humanize = (value: string | null | undefined) => {
  if (!value) return "—";
  const text = value.replace(/[_.-]+/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export const shortId = (id: string | null | undefined) => (id ? `…${id.slice(-6)}` : "—");

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
export const timeAgo = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [60, "minute"],
    [24, "hour"],
    [30, "day"],
    [12, "month"],
    [Infinity, "year"],
  ];
  let value = seconds;
  for (const [size, unit] of steps) {
    if (Math.abs(value) < size) return relative.format(value, unit);
    value = Math.round(value / size);
  }
  return relative.format(value, "year");
};

// a <input type="datetime-local"> value from an ISO string, and back
export const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return "";
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};
export const fromLocalInput = (value: string) =>
  value ? new Date(value).toISOString() : undefined;
