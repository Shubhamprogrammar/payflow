"use client";

import type { ReadinessReport } from "@/types/api";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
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
      <div className="border-ink-200 flex flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
        <div>
          <h2 className="text-ink-950 text-base font-semibold">PayFlow API</h2>
          <p className="text-ink-500 text-sm">
            {dataUpdatedAt > 0
              ? `Last checked ${timeFormatter.format(dataUpdatedAt)}`
              : "Waiting for first check"}
            {isFetching ? " · refreshing…" : ""}
          </p>
        </div>
        {overall === "ready" && <StatusBadge tone="success">Operational</StatusBadge>}
        {overall === "not_ready" && <StatusBadge tone="warning">Degraded</StatusBadge>}
        {overall === "unreachable" && <StatusBadge tone="danger">Unreachable</StatusBadge>}
      </div>

      {unreachable || !report ? (
        <p className="text-ink-700 px-6 py-5 text-sm">
          The API could not be reached. In the{" "}
          <code className="bg-ink-100 rounded px-1.5 py-0.5 font-mono text-xs">backend/</code>{" "}
          folder, run{" "}
          <code className="bg-ink-100 rounded px-1.5 py-0.5 font-mono text-xs">
            npm run infra:up
          </code>{" "}
          then{" "}
          <code className="bg-ink-100 rounded px-1.5 py-0.5 font-mono text-xs">npm run dev</code>.
        </p>
      ) : (
        <ul className="divide-ink-200 divide-y">
          {Object.entries(report.checks).map(([name, check]) => (
            <li key={name} className="flex items-center justify-between gap-4 px-6 py-4">
              <div className="min-w-0">
                <p className="text-ink-900 text-sm font-medium">
                  {DEPENDENCY_LABELS[name] ?? name}
                </p>
                {check.error && <p className="text-danger-600 truncate text-xs">{check.error}</p>}
              </div>
              <div className="flex items-center gap-4">
                <span className="text-ink-500 font-mono text-xs tabular-nums">
                  {check.latencyMs} ms
                </span>
                <StatusBadge tone={check.status === "up" ? "success" : "danger"}>
                  {check.status === "up" ? "Up" : "Down"}
                </StatusBadge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
