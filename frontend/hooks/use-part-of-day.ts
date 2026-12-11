"use client";

import { useSyncExternalStore } from "react";

export type PartOfDay = "morning" | "afternoon" | "evening" | "night";

/** Buckets the browser's local hour: 5–11 morning, 12–16 afternoon, 17–21 evening, else night. */
export function partOfDay(hour: number): PartOfDay {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}

const current = () => partOfDay(new Date().getHours());

// Re-check once a minute so a tab left open rolls over from morning to afternoon.
const subscribe = (notify: () => void) => {
  const timer = window.setInterval(notify, 60_000);
  return () => window.clearInterval(timer);
};

/**
 * The user's local part of day. Null during server rendering and hydration,
 * because the server doesn't know the visitor's time zone.
 */
export function usePartOfDay(): PartOfDay | null {
  return useSyncExternalStore(subscribe, current, () => null);
}

export const GREETING: Record<PartOfDay, string> = {
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  night: "Working late",
};
