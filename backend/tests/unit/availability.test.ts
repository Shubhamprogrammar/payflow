import { describe, expect, it } from "vitest";
import {
  generateSlots,
  hasOverlappingWindows,
  isBookableSlot,
  isValidTimezone,
  zonedTimeToUtc,
  type Availability,
} from "../../src/utils/availability.js";

const base: Availability = {
  timezone: "Asia/Kolkata",
  weekly: [{ day: 1, start: "09:00", end: "12:00" }], // mondays
  durationMinutes: 60,
  bufferMinutes: 0,
  capacity: 1,
  bookingWindowDays: 365,
  minNoticeMinutes: 0,
  blockedDates: [],
};

const iso = (slots: { start: Date }[]) => slots.map((s) => s.start.toISOString());
const NOW = new Date("2026-01-01T00:00:00Z");

describe("generateSlots", () => {
  it("creates hourly slots in the seller's time zone (india is UTC+5:30)", () => {
    // 2026-12-07 is a monday
    const slots = generateSlots(
      base,
      new Date("2026-12-07T00:00:00Z"),
      new Date("2026-12-08T00:00:00Z"),
      NOW,
    );
    expect(iso(slots)).toEqual([
      "2026-12-07T03:30:00.000Z",
      "2026-12-07T04:30:00.000Z",
      "2026-12-07T05:30:00.000Z",
    ]);
    expect(slots[0]?.end.toISOString()).toBe("2026-12-07T04:30:00.000Z");
  });

  it("leaves a buffer between slots and never runs past the window end", () => {
    const slots = generateSlots(
      { ...base, bufferMinutes: 15 },
      new Date("2026-12-07T00:00:00Z"),
      new Date("2026-12-08T00:00:00Z"),
      NOW,
    );
    // 09:00, 10:15. 11:30 would end at 12:30, after the window closes
    expect(iso(slots)).toEqual(["2026-12-07T03:30:00.000Z", "2026-12-07T04:45:00.000Z"]);
  });

  it("supports several windows per day and several days", () => {
    const availability = {
      ...base,
      weekly: [
        { day: 1, start: "09:00", end: "10:00" },
        { day: 1, start: "14:00", end: "15:00" },
        { day: 2, start: "09:00", end: "10:00" },
      ],
    };
    const slots = generateSlots(
      availability,
      new Date("2026-12-07T00:00:00Z"),
      new Date("2026-12-09T00:00:00Z"),
      NOW,
    );
    expect(iso(slots)).toEqual([
      "2026-12-07T03:30:00.000Z",
      "2026-12-07T08:30:00.000Z",
      "2026-12-08T03:30:00.000Z",
    ]);
  });

  it("follows daylight saving time: 09:00 in new york is 14:00Z in winter, 13:00Z in summer", () => {
    const ny = {
      ...base,
      timezone: "America/New_York",
      weekly: [{ day: 0, start: "09:00", end: "10:00" }],
    };
    // 2026-03-01 and 2026-03-08 are sundays, clocks go forward on 03-08
    const slots = generateSlots(
      ny,
      new Date("2026-03-01T00:00:00Z"),
      new Date("2026-03-09T00:00:00Z"),
      NOW,
    );
    expect(iso(slots)).toEqual(["2026-03-01T14:00:00.000Z", "2026-03-08T13:00:00.000Z"]);
  });

  it("skips the hour that does not exist when clocks go forward", () => {
    const ny = {
      ...base,
      timezone: "America/New_York",
      weekly: [{ day: 0, start: "01:00", end: "04:00" }],
    };
    const slots = generateSlots(
      ny,
      new Date("2026-03-08T00:00:00Z"),
      new Date("2026-03-09T00:00:00Z"),
      NOW,
    );
    // 01:00 EST, (02:00 never happens), 03:00 EDT
    expect(iso(slots)).toEqual(["2026-03-08T06:00:00.000Z", "2026-03-08T07:00:00.000Z"]);
  });

  it("handles the night clocks go back (01:00 happens twice, we use the first)", () => {
    const ny = {
      ...base,
      timezone: "America/New_York",
      weekly: [{ day: 0, start: "00:00", end: "04:00" }],
    };
    // 2026-11-01 is a sunday, clocks go back at 02:00 EDT -> 01:00 EST
    const slots = generateSlots(
      ny,
      new Date("2026-11-01T00:00:00Z"),
      new Date("2026-11-02T00:00:00Z"),
      NOW,
    );
    expect(iso(slots)).toEqual([
      "2026-11-01T04:00:00.000Z", // 00:00 EDT
      "2026-11-01T05:00:00.000Z", // 01:00 EDT (first one)
      "2026-11-01T07:00:00.000Z", // 02:00 EST
      "2026-11-01T08:00:00.000Z", // 03:00 EST
    ]);
  });

  it("works for zones far from UTC, where the local day starts the previous UTC day", () => {
    // kiritimati is UTC+14: monday 09:00 there is sunday 19:00Z
    const kiri = {
      ...base,
      timezone: "Pacific/Kiritimati",
      weekly: [{ day: 1, start: "09:00", end: "10:00" }],
    };
    const slots = generateSlots(
      kiri,
      new Date("2026-12-06T00:00:00Z"),
      new Date("2026-12-07T00:00:00Z"),
      NOW,
    );
    expect(iso(slots)).toEqual(["2026-12-06T19:00:00.000Z"]);
  });

  it("skips blocked dates (in the seller's local calendar)", () => {
    const slots = generateSlots(
      { ...base, blockedDates: ["2026-12-07"] },
      new Date("2026-12-07T00:00:00Z"),
      new Date("2026-12-15T00:00:00Z"),
      NOW,
    );
    expect(iso(slots)).toEqual([
      "2026-12-14T03:30:00.000Z",
      "2026-12-14T04:30:00.000Z",
      "2026-12-14T05:30:00.000Z",
    ]);
  });

  it("respects minimum notice and the booking window", () => {
    const now = new Date("2026-12-07T03:00:00Z");
    const notice = generateSlots(
      { ...base, minNoticeMinutes: 90 },
      new Date("2026-12-07T00:00:00Z"),
      new Date("2026-12-08T00:00:00Z"),
      now,
    );
    // 03:30Z is only 30 min away, 04:30Z is exactly 90 min away
    expect(iso(notice)).toEqual(["2026-12-07T04:30:00.000Z", "2026-12-07T05:30:00.000Z"]);

    const window = generateSlots(
      { ...base, bookingWindowDays: 7 },
      new Date("2026-12-07T00:00:00Z"),
      new Date("2026-12-31T00:00:00Z"),
      now,
    );
    // the window ends at 2026-12-14T03:00Z, just before next monday's first slot (03:30Z)
    expect(window).toHaveLength(3);

    const longer = generateSlots(
      { ...base, bookingWindowDays: 8 },
      new Date("2026-12-07T00:00:00Z"),
      new Date("2026-12-31T00:00:00Z"),
      now,
    );
    expect(longer).toHaveLength(6);
  });

  it("only returns slots starting inside [from, to)", () => {
    const slots = generateSlots(
      base,
      new Date("2026-12-07T04:30:00Z"),
      new Date("2026-12-07T05:30:00Z"),
      NOW,
    );
    expect(iso(slots)).toEqual(["2026-12-07T04:30:00.000Z"]);
  });

  it("returns nothing for slots in the past", () => {
    const slots = generateSlots(
      base,
      new Date("2026-12-07T00:00:00Z"),
      new Date("2026-12-08T00:00:00Z"),
      new Date("2026-12-09T00:00:00Z"),
    );
    expect(slots).toEqual([]);
  });
});

describe("isBookableSlot", () => {
  it("accepts an exact slot start and rejects anything off the grid", () => {
    expect(isBookableSlot(base, new Date("2026-12-07T04:30:00Z"), NOW)).toBe(true);
    expect(isBookableSlot(base, new Date("2026-12-07T04:31:00Z"), NOW)).toBe(false);
    // tuesday, no window
    expect(isBookableSlot(base, new Date("2026-12-08T04:30:00Z"), NOW)).toBe(false);
  });
});

describe("helpers", () => {
  it("validates IANA time zones", () => {
    expect(isValidTimezone("Asia/Kolkata")).toBe(true);
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
  });

  it("finds overlapping windows on the same day only", () => {
    expect(
      hasOverlappingWindows([
        { day: 1, start: "09:00", end: "12:00" },
        { day: 1, start: "11:00", end: "13:00" },
      ]),
    ).toBe(true);
    expect(
      hasOverlappingWindows([
        { day: 1, start: "09:00", end: "12:00" },
        { day: 1, start: "12:00", end: "13:00" },
        { day: 2, start: "10:00", end: "11:00" },
      ]),
    ).toBe(false);
  });

  it("converts local time to UTC and returns null for a skipped time", () => {
    expect(zonedTimeToUtc(2026, 12, 7, 9 * 60, "Asia/Kolkata")).toBe(
      Date.parse("2026-12-07T03:30:00Z"),
    );
    expect(zonedTimeToUtc(2026, 3, 8, 2 * 60 + 30, "America/New_York")).toBeNull();
  });
});
