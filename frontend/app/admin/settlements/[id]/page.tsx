"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { SkippedList } from "@/components/admin/settlement-batch";
import { TransferTable } from "@/components/admin/settlement-transfers";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney, humanize, shortId } from "@/lib/format";
import { settlementsApi } from "@/services/admin";

export default function SettlementPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: ["admin", "settlements", "detail", id],
    queryFn: () => settlementsApi.get(id),
  });

  return (
    <>
      <PageHeader
        kicker="Settlement batch"
        title={`Batch ${shortId(id)}`}
        actions={
          <ButtonLink href="/admin/settlements" tone="paper" size="sm">
            ← Settlements
          </ButtonLink>
        }
      />
      <QueryState query={query}>
        {(s) => (
          <div className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-3">
              <Card className="receipt pb-4 shadow-none">
                <CardHeader title="Docket">
                  <Stamp status={s.status} />
                </CardHeader>
                <div className="px-5 py-2">
                  <DetailList
                    items={[
                      ["Trigger", humanize(s.trigger)],
                      ["Started", formatDateTime(s.createdAt)],
                      ["Completed", formatDateTime(s.completedAt)],
                      ["Cut-off", formatDateTime(s.cutoffAt)],
                      ["Hold days", s.holdDays],
                      ["Min payout", formatMoney(s.minPayoutPaise)],
                      [
                        "Key",
                        <span key="k" className="font-mono text-xs">
                          {s.key}
                        </span>,
                      ],
                    ]}
                  />
                </div>
              </Card>
              <Card tone="mint">
                <CardHeader title="Totals" />
                <div className="space-y-2 px-5 py-4">
                  {s.totals.length === 0 && <p className="text-sm">Nothing was paid.</p>}
                  {s.totals.map((t) => (
                    <p key={t.currency} className="font-display text-3xl font-black">
                      {formatMoney(t.amountPaise, t.currency)}
                      <span className="ml-2 font-mono text-xs font-bold">×{t.transfers}</span>
                    </p>
                  ))}
                  <p className="font-mono text-[11px] tracking-wide uppercase">
                    {Object.entries(s.counts)
                      .map(([status, n]) => `${humanize(status)} ${n}`)
                      .join(" · ")}
                  </p>
                </div>
              </Card>
              <Card tone="marigold">
                <CardHeader title="Skipped" />
                <div className="px-5 py-3">
                  <SkippedList skipped={s.skipped} />
                </div>
              </Card>
            </div>
            <TransferTable transfers={s.transfers} />
          </div>
        )}
      </QueryState>
    </>
  );
}
