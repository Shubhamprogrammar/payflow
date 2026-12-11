"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { GREETING, usePartOfDay } from "@/hooks/use-part-of-day";
import { SummaryStats } from "@/components/admin/analytics-report";
import { AttentionTray } from "@/components/admin/overview-attention";
import { BooksCard, QueueTable, SystemChecks } from "@/components/admin/system-board";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Stat } from "@/components/ui/stat";
import { QueryState } from "@/components/ui/states";
import { useAuth } from "@/hooks/use-auth";
import { formatBps } from "@/lib/format";
import { ledgerApi, platformAnalyticsApi, systemApi } from "@/services/admin";

export default function AdminOverviewPage() {
  const { user } = useAuth();
  const [now] = useState(() => Date.now());
  const analytics = useQuery({
    queryKey: ["admin", "analytics", "overview", now],
    queryFn: () =>
      platformAnalyticsApi.get({
        from: new Date(now - 30 * 86_400_000).toISOString(),
        to: new Date(now).toISOString(),
      }),
  });
  const status = useQuery({
    queryKey: ["admin", "system"],
    queryFn: systemApi.status,
    refetchInterval: 60_000,
  });
  const integrity = useQuery({
    queryKey: ["admin", "ledger", "integrity"],
    queryFn: ledgerApi.integrity,
  });

  const part = usePartOfDay();

  return (
    <>
      <PageHeader
        kicker={`Back office · ${part ?? "daily"} edition`}
        title={`${part ? GREETING[part] : "Good day"}, ${user?.name.split(" ")[0] ?? "clerk"}.`}
        actions={
          <ButtonLink href="/admin/analytics" tone="paper" size="sm">
            Full almanac →
          </ButtonLink>
        }
      >
        The last 30 days of the bazaar, the in-tray, and how the machinery is holding up.
      </PageHeader>

      <section className="mb-10">
        <h2 className="font-display mb-4 text-2xl font-bold">In-tray</h2>
        <AttentionTray />
      </section>

      <section className="mb-10 space-y-4">
        <h2 className="font-display text-2xl font-bold">Last 30 days</h2>
        <QueryState query={analytics}>
          {(report) => (
            <>
              <SummaryStats report={report} />
              <div className="grid gap-4 sm:grid-cols-3">
                <Stat
                  label="Payment success"
                  value={formatBps(report.payments.successRateBps)}
                  note={`${report.payments.captured} of ${report.payments.attempts} attempts`}
                />
                <Stat
                  label="New faces"
                  value={report.growth.newCustomers}
                  note={`${report.growth.newSellers} new sellers`}
                />
                <Stat
                  label="Upcoming bookings"
                  value={report.bookings.upcoming}
                  note={`No-show rate ${formatBps(report.bookings.noShowRateBps)}`}
                />
              </div>
            </>
          )}
        </QueryState>
      </section>

      <section className="space-y-6">
        <h2 className="font-display text-2xl font-bold">Machine room</h2>
        <QueryState query={status}>{(data) => <SystemChecks status={data} />}</QueryState>
        <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
          <QueryState query={status}>{(data) => <QueueTable status={data} />}</QueryState>
          <QueryState query={integrity}>{(report) => <BooksCard report={report} />}</QueryState>
        </div>
      </section>
    </>
  );
}
