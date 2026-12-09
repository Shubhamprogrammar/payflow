"use client";

import type { ReadinessReport } from "@/types/api";
import { Card, CardHeader } from "@/components/ui/card";
import { Stamp } from "@/components/ui/stamp";
import { useReadiness } from "@/hooks/use-readiness";
import { isApiClientError } from "@/lib/api-client";

const DEPENDENCY_LABELS: Record<string, string> = {
  mongodb: "MongoDB (replica set)",
  redis: "Redis",
  lifecycle: "API instance",
};

const timeFormatter = new Intl.DateTimeFormat("en-IN", { timeStyle: "medium" });

export function SystemStatus({ initialReport }: { initialReport: ReadinessReport | undefined }) {
  const { data: report, error, isFetching, dataUpdatedAt } = useReadiness(initialReport);

  const unreachable =
    !report || (error && isApiClientError(error) && error.code === "NETWORK_ERROR");
  const overall = unreachable ? "unreachable" : report.status;

  return (
    <Card>
      <CardHeader title="PayFlow API">
        {overall === "ready" && <Stamp status="ok" label="Running" />}
        {overall === "not_ready" && <Stamp status="DEGRADED" label="Sputtering" />}
        {overall === "unreachable" && <Stamp status="down" label="Unreachable" />}
      </CardHeader>
      <p className="text-ink-faint border-ink/20 border-b border-dashed px-5 py-2 font-mono text-xs">
        {dataUpdatedAt > 0
          ? `Last checked ${timeFormatter.format(dataUpdatedAt)}`
          : "Waiting for first check"}
        {isFetching ? " · refreshing…" : ""}
      </p>

      {unreachable || !report ? (
        <p className="text-ink-soft px-5 py-5 text-sm">
          The API could not be reached. In the{" "}
          <code className="bg-paper-deep px-1.5 py-0.5 font-mono text-xs">backend/</code> folder,
          run{" "}
          <code className="bg-paper-deep px-1.5 py-0.5 font-mono text-xs">npm run infra:up</code>{" "}
          then <code className="bg-paper-deep px-1.5 py-0.5 font-mono text-xs">npm run dev</code>.
        </p>
      ) : (
        <ul className="divide-ink/20 divide-y divide-dashed">
          {Object.entries(report.checks).map(([name, check]) => (
            <li key={name} className="flex items-center justify-between gap-4 px-5 py-4">
              <div className="min-w-0">
                <p className="text-sm font-bold">{DEPENDENCY_LABELS[name] ?? name}</p>
                {check.error && <p className="text-tomato truncate text-xs">{check.error}</p>}
              </div>
              <div className="flex items-center gap-4">
                <span className="text-ink-faint font-mono text-xs tabular-nums">
                  {check.latencyMs} ms
                </span>
                <Stamp status={check.status} label={check.status === "up" ? "Up" : "Down"} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
