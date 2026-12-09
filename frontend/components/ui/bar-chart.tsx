import { cn } from "@/lib/cn";

export interface BarDatum {
  readonly label: string;
  readonly value: number;
  readonly secondary?: number;
}

// a hand-printed bar chart in plain svg. values are drawn, never computed for money.
export function BarChart({
  data,
  format,
  primaryLabel,
  secondaryLabel,
  className,
}: {
  data: readonly BarDatum[];
  format: (value: number) => string;
  primaryLabel: string;
  secondaryLabel?: string;
  className?: string;
}) {
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.secondary ?? 0)));
  const height = 180;
  const barWidth = Math.max(6, Math.min(36, 640 / Math.max(1, data.length) - 8));
  const step = barWidth + 8;
  const width = Math.max(320, data.length * step + 16);

  return (
    <figure className={cn("flex flex-col gap-3", className)}>
      <div className="overflow-x-auto">
        <svg
          role="img"
          aria-label={`${primaryLabel} by period`}
          viewBox={`0 0 ${width} ${height + 28}`}
          className="h-56 min-w-full"
          preserveAspectRatio="none"
        >
          {[0.25, 0.5, 0.75, 1].map((f) => (
            <line
              key={f}
              x1={0}
              x2={width}
              y1={height - height * f}
              y2={height - height * f}
              stroke="currentColor"
              strokeOpacity={0.15}
              strokeDasharray="4 4"
            />
          ))}
          {data.map((d, index) => {
            const x = 8 + index * step;
            const h = (d.value / max) * (height - 8);
            const h2 = ((d.secondary ?? 0) / max) * (height - 8);
            return (
              <g key={d.label}>
                <title>{`${d.label}: ${format(d.value)}${
                  d.secondary !== undefined ? ` · ${secondaryLabel}: ${format(d.secondary)}` : ""
                }`}</title>
                <rect x={x + 3} y={height - h + 3} width={barWidth} height={h} fill="#1d1a16" />
                <rect
                  x={x}
                  y={height - h}
                  width={barWidth}
                  height={h}
                  fill="#2c4bff"
                  stroke="#1d1a16"
                  strokeWidth={1.5}
                />
                {d.secondary !== undefined && h2 > 0 && (
                  <rect
                    x={x}
                    y={height - h2}
                    width={barWidth}
                    height={h2}
                    fill="#ff4f8b"
                    stroke="#1d1a16"
                    strokeWidth={1.5}
                  />
                )}
                {(data.length <= 14 || index % Math.ceil(data.length / 10) === 0) && (
                  <text
                    x={x + barWidth / 2}
                    y={height + 18}
                    textAnchor="middle"
                    fontSize={10}
                    fontFamily="var(--font-space-mono), monospace"
                    fill="currentColor"
                  >
                    {d.label.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption className="flex flex-wrap gap-4 font-mono text-[11px] tracking-wider uppercase">
        <span className="flex items-center gap-1.5">
          <span className="bg-cobalt border-ink size-3 border" /> {primaryLabel}
        </span>
        {secondaryLabel && (
          <span className="flex items-center gap-1.5">
            <span className="bg-rose border-ink size-3 border" /> {secondaryLabel}
          </span>
        )}
        <span className="text-ink-faint">Peak {format(max)}</span>
      </figcaption>
    </figure>
  );
}
