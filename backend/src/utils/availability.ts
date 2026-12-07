// turns a service's weekly opening hours into bookable time slots.
// pure functions only (no database), so they are easy to unit test.
//
// sellers think in their own local time ("mondays 09:00-17:00 in Asia/Kolkata"),
// but we store and compare instants in UTC. the tricky part is daylight saving:
// in New York, 09:00 is 13:00 UTC in summer and 14:00 UTC in winter.

export interface WeeklyWindow {
  // 0 = sunday ... 6 = saturday (same as Date.getDay())
  day: number;
  // "HH:MM", 24h, local time of the service
  start: string;
  end: string;
}

export interface Availability {
  timezone: string;
  weekly: WeeklyWindow[];
  durationMinutes: number;
  // gap after each slot (cleanup, travel)
  bufferMinutes: number;
  // how many bookings one slot can take (1 for a haircut, 20 for a class)
  capacity: number;
  // customers can book this many days ahead
  bookingWindowDays: number;
  // no booking closer than this to the start
  minNoticeMinutes: number;
  // local dates the seller is closed, "YYYY-MM-DD"
  blockedDates: string[];
}

export interface Slot {
  start: Date;
  end: Date;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const toMinutes = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
};

export const isValidTimezone = (timezone: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
};

// true if two windows on the same day overlap (touching is fine: 09-12 and 12-17)
export const hasOverlappingWindows = (weekly: WeeklyWindow[]) => {
  for (let day = 0; day < 7; day++) {
    const windows = weekly
      .filter((w) => w.day === day)
      .map((w) => [toMinutes(w.start), toMinutes(w.end)] as const)
      .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < windows.length; i++) {
      const previous = windows[i - 1];
      const current = windows[i];
      if (previous && current && current[0] < previous[1]) return true;
    }
  }
  return false;
};

// ---------- timezone helpers ----------

const formatters = new Map<string, Intl.DateTimeFormat>();

const formatterFor = (timezone: string) => {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timezone, formatter);
  }
  return formatter;
};

// the wall-clock time in `timezone` at `instant`, as numbers
const wallClock = (instant: number, timezone: string) => {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timezone).formatToParts(new Date(instant))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 0,
    month: parts.month ?? 1,
    day: parts.day ?? 1,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
};

// how far `timezone` is ahead of UTC at `instant`, in ms (india: +5h30m)
const offsetAt = (instant: number, timezone: string) => {
  const w = wallClock(instant, timezone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
};

// local date + minutes after midnight -> UTC instant. returns null for a time
// that does not exist (the hour skipped when clocks go forward).
// for a time that happens twice (clocks go back) we take the first one.
export const zonedTimeToUtc = (
  year: number,
  month: number,
  day: number,
  minutes: number,
  timezone: string,
) => {
  const guess = Date.UTC(year, month - 1, day, 0, minutes);
  // real offsets are between -12h and +14h, so the true instant is within 14h of
  // `guess`. sampling the offset before, at and after covers a clock change
  // anywhere in that range. earliest candidate first.
  const HOURS_14 = 14 * 60 * MINUTE;
  const candidates = [
    ...new Set([-HOURS_14, 0, HOURS_14].map((shift) => guess - offsetAt(guess + shift, timezone))),
  ];
  candidates.sort((a, b) => a - b);

  for (const instant of candidates) {
    const w = wallClock(instant, timezone);
    const matches =
      w.year === year && w.month === month && w.day === day && w.hour * 60 + w.minute === minutes;
    if (matches) return instant;
  }
  return null;
};

// the local calendar date at `instant`
const localDate = (instant: number, timezone: string) => {
  const w = wallClock(instant, timezone);
  return { year: w.year, month: w.month, day: w.day };
};

const pad = (n: number) => String(n).padStart(2, "0");

// ---------- slots ----------

// every bookable slot that starts in [from, to). `now` is passed in (not read
// from the clock) so tests are repeatable.
export const generateSlots = (
  availability: Availability,
  from: Date,
  to: Date,
  now: Date,
): Slot[] => {
  const { timezone, durationMinutes, bufferMinutes } = availability;
  const blocked = new Set(availability.blockedDates);

  // a slot must start between these two instants to be bookable
  const earliest = Math.max(from.getTime(), now.getTime() + availability.minNoticeMinutes * MINUTE);
  const latest = Math.min(to.getTime(), now.getTime() + availability.bookingWindowDays * DAY);
  if (earliest >= latest) return [];

  const slots: Slot[] = [];
  const seen = new Set<number>();

  // walk local calendar dates one by one (not 24h steps: a daylight saving day is
  // 23 or 25 hours long). start a day early and end a day late so days that only
  // partly overlap [from, to) are not missed.
  const first = localDate(earliest - DAY, timezone);
  const last = localDate(latest + DAY, timezone);
  const lastKey = Date.UTC(last.year, last.month - 1, last.day);

  for (
    let date = Date.UTC(first.year, first.month - 1, first.day);
    date <= lastKey;
    date += DAY // plain calendar math in UTC, no time zone involved
  ) {
    const calendar = new Date(date);
    const year = calendar.getUTCFullYear();
    const month = calendar.getUTCMonth() + 1;
    const day = calendar.getUTCDate();
    const dateKey = `${year}-${pad(month)}-${pad(day)}`;
    if (blocked.has(dateKey)) continue;

    const weekday = calendar.getUTCDay();
    for (const window of availability.weekly.filter((w) => w.day === weekday)) {
      const windowEnd = toMinutes(window.end);
      for (
        let minute = toMinutes(window.start);
        minute + durationMinutes <= windowEnd;
        minute += durationMinutes + bufferMinutes
      ) {
        const start = zonedTimeToUtc(year, month, day, minute, timezone);
        if (start === null || seen.has(start)) continue;
        if (start < earliest || start >= latest) continue;
        seen.add(start);
        slots.push({ start: new Date(start), end: new Date(start + durationMinutes * MINUTE) });
      }
    }
  }

  return slots.sort((a, b) => a.start.getTime() - b.start.getTime());
};

// true if `start` is exactly one of the service's bookable slots right now
export const isBookableSlot = (availability: Availability, start: Date, now: Date) =>
  generateSlots(availability, start, new Date(start.getTime() + MINUTE), now).some(
    (slot) => slot.start.getTime() === start.getTime(),
  );
