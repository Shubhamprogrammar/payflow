"use client";

import { useQuery } from "@tanstack/react-query";
import { QueueTable, SystemChecks } from "@/components/admin/system-board";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { env } from "@/lib/env";
import { systemApi } from "@/services/admin";
import { fetchReadiness } from "@/services/health";

export default function SystemPage() {
  const status = useQuery({
    queryKey: ["admin", "system"],
    queryFn: systemApi.status,
    refetchInterval: 30_000,
  });
  const readiness = useQuery({
    queryKey: ["health", "readiness", "admin"],
    queryFn: () => fetchReadiness(env.publicApiUrl),
    refetchInterval: 30_000,
    retry: false,
  });

  return (
    <>
      <PageHeader
        kicker="Engine room"
        title="System"
        actions={
          <Button
            tone="paper"
            size="sm"
            busy={status.isFetching}
            onClick={() => {
              void status.refetch();
              void readiness.refetch();
            }}
          >
            Refresh
          </Button>
        }
      >
        Refreshes every 30 seconds.
      </PageHeader>
      <div className="space-y-6">
        <Card>
          <CardHeader title="API readiness">
            {readiness.data && (
              <Stamp status={readiness.data.status === "ready" ? "ready" : "down"} />
            )}
          </CardHeader>
          <div className="p-5">
            <QueryState query={readiness}>
              {(report) => (
                <ul className="flex flex-wrap gap-3">
                  {Object.entries(report.checks).map(([name, check]) => (
                    <li
                      key={name}
                      className="border-ink bg-card flex items-center gap-3 rounded-full border-2 px-4 py-1.5"
                    >
                      <span className="font-mono text-xs font-bold uppercase">{name}</span>
                      <Stamp status={check.status} />
                      <span className="text-ink-faint font-mono text-[11px]">
                        {check.latencyMs} ms
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </QueryState>
          </div>
        </Card>
        <QueryState query={status}>
          {(data) => (
            <div className="space-y-6">
              <SystemChecks status={data} />
              <QueueTable status={data} />
            </div>
          )}
        </QueryState>
      </div>
    </>
  );
}
