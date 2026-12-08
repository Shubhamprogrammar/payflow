import type { AnalyticsInterval } from "../config/constants.js";

// pure helpers for the analytics reports: time buckets, empty-period filling and
// rates in whole numbers. no database here, so they are unit tested.

const DAY_MS = 86_400_000;

// "2026-12-07" in the given time zone
const localDay = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);

// the bucket a local day falls in: itself, the monday of its week, or the 1st of its month.
// the same keys mongodb makes with $dateTrunc (startOfWeek monday) + $dateToString.
export const bucketOf = (day: string, interval: AnalyticsInterval) => {
  if (interval === "day") return day;
  if (interval === "month") return `${day.slice(0, 8)}01`;
  const date = new Date(`${day}T00:00:00Z`);
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - sinceMonday * DAY_MS).toISOString().slice(0, 10);
};

// every bucket key in [from, to), oldest first, so a chart has no gaps
export const bucketKeys = (from: Date, to: Date, interval: AnalyticsInterval, timeZone: string) => {
  const keys: string[] = [];
  // step a little under a day apart so no local day is skipped, then de-duplicate
  for (let t = from.getTime(); t < to.getTime(); t += DAY_MS / 2) {
    const key = bucketOf(localDay(new Date(t), timeZone), interval);
    if (keys.at(-1) !== key) keys.push(key);
  }
  const last = bucketOf(localDay(new Date(to.getTime() - 1), timeZone), interval);
  if (to > from && keys.at(-1) !== last) keys.push(last);
  return keys;
};

// one row per key; periods with no data get `empty`
export const fillSeries = <T extends object>(
  keys: readonly string[],
  rows: ReadonlyMap<string, T>,
  empty: T,
) => keys.map((period) => ({ period, ...(rows.get(period) ?? empty) }));

// part / whole in basis points (10000 = 100%), 0 when there is nothing to divide
export const rateBps = (part: number, whole: number) =>
  whole > 0 ? Math.round((part * 10_000) / whole) : 0;

// average in whole paise (rounded half up), 0 for no items
export const averagePaise = (total: number, count: number) =>
  count > 0 ? Math.round(total / count) : 0;
