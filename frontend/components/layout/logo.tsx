import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";

// the payflow mark: a bold P on a cobalt tile with a marigold coin in its loop.
// the coin drops in on load; on hover or keyboard focus the tile tilts, the coin
// rolls out and "flow" ripples. motion lives in globals.css (.logo-*).
// app/icon.svg is the same drawing.

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      aria-hidden
      className={cn(
        "logo-tile size-10 shrink-0 drop-shadow-[2px_2px_0_var(--color-ink)]",
        className,
      )}
    >
      <rect
        x={1}
        y={1}
        width={38}
        height={38}
        rx={11}
        fill="var(--color-cobalt)"
        stroke="var(--color-ink)"
        strokeWidth={2}
      />
      <path
        d="M14 30V10h7.5a7.5 7.5 0 0 1 0 15H14"
        fill="none"
        stroke="var(--color-card)"
        strokeWidth={5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        className="logo-coin"
        cx={21.3}
        cy={17.5}
        r={3.4}
        fill="var(--color-marigold)"
        stroke="var(--color-ink)"
        strokeWidth={1.4}
      />
    </svg>
  );
}

const FLOW = ["f", "l", "o", "w"] as const;

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("logo flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="text-[1.6rem] leading-none font-extrabold tracking-[-0.045em]">
        pay
        <span className="text-cobalt">
          {FLOW.map((letter, index) => (
            <span key={letter} className="logo-letter" style={{ "--i": index } as CSSProperties}>
              {letter}
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}
