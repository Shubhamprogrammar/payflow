"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { TransferActions } from "@/components/admin/settlement-transfers";
import { Mono } from "@/components/admin/toolbar";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney, humanize } from "@/lib/format";
import { settlementsApi } from "@/services/admin";

export default function AdminTransferPage() {
  const { id } = useParams<{ id: string }>();
  // the key starts with ["admin", "settlements"] so sync / cancel refresh this page
  const query = useQuery({
    queryKey: ["admin", "settlements", "transfer", id],
    queryFn: () => settlementsApi.transfer(id),
  });

  return (
    <QueryState query={query}>
      {(transfer) => (
        <>
          <PageHeader
            kicker="Payout"
            title={formatMoney(transfer.amountPaise, transfer.currency)}
            actions={<TransferActions transfer={transfer} />}
          >
            <Link href="/admin/settlements" className="underline underline-offset-4">
              ← Settlements
            </Link>
          </PageHeader>
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Transfer">
                <Stamp status={transfer.status} />
              </CardHeader>
              <div className="px-5 py-3">
                <DetailList
                  items={[
                    ["Rail", humanize(transfer.rail)],
                    ["Payout account", transfer.accountId ?? "—"],
                    ["Provider transfer", transfer.providerTransferId ?? "—"],
                    ["Provider status", transfer.providerStatus ?? "—"],
                    ["Submit attempts", transfer.submitAttempts],
                    [
                      "Seller",
                      <Link
                        key="s"
                        href={`/admin/settlements/sellers/${transfer.sellerId}`}
                        className="text-cobalt font-mono text-xs underline"
                      >
                        {transfer.sellerId}
                      </Link>,
                    ],
                    [
                      "Batch",
                      <Link
                        key="b"
                        href={`/admin/settlements/${transfer.settlementId}`}
                        className="text-cobalt font-mono text-xs underline"
                      >
                        {transfer.settlementId}
                      </Link>,
                    ],
                    ["Transfer id", <Mono key="t">{transfer.id}</Mono>],
                  ]}
                />
                {transfer.lastError && (
                  <p className="text-tomato mt-3 text-sm">
                    Last error: {transfer.lastError.description ?? transfer.lastError.code}
                  </p>
                )}
              </div>
            </Card>
            <Card tone="paper">
              <CardHeader title="Timeline" />
              <div className="px-5 py-3">
                <DetailList
                  items={[
                    ["Calculated", formatDateTime(transfer.createdAt)],
                    Boolean(transfer.initiatedAt) && [
                      "Initiated",
                      formatDateTime(transfer.initiatedAt),
                    ],
                    Boolean(transfer.processedAt) && [
                      "Processed",
                      formatDateTime(transfer.processedAt),
                    ],
                    Boolean(transfer.settledAt) && ["Settled", formatDateTime(transfer.settledAt)],
                    Boolean(transfer.failedAt) && ["Failed", formatDateTime(transfer.failedAt)],
                    Boolean(transfer.reversedAt) && [
                      "Reversed",
                      formatDateTime(transfer.reversedAt),
                    ],
                    ["Last update", formatDateTime(transfer.updatedAt)],
                  ]}
                />
              </div>
            </Card>
          </div>
        </>
      )}
    </QueryState>
  );
}
