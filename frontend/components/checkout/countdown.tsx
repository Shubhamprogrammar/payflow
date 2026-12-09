"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";

// mm:ss until the held stock and slots are released
export function Countdown({ until, className }: { until: string; className?: string }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const left = Math.max(0, Math.floor((new Date(until).getTime() - now) / 1000));
  const minutes = Math.floor(left / 60);
  const seconds = left % 60;
  return (
    <span
      role="timer"
      aria-label={`${minutes} minutes ${seconds} seconds left`}
      className={cn("font-mono font-bold tabular-nums", left < 120 ? "text-tomato" : "", className)}
    >
      {String(minutes).padStart(2, "0")}:{String(seconds).padStart(2, "0")}
    </span>
  );
}
