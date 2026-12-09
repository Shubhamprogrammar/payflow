"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { RefundActions } from "@/components/admin/refund-actions";
import { Mono } from "@/components/admin/toolbar";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney, humanize } from "@/lib/format";
import { allRefundsApi } from "@/services/admin";

export default function AdminRefundPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: ["admin", "refunds", id],
    queryFn: () => allRefundsApi.get(id),
  });

  return (
    <QueryState query={query}>
      {(r) => (
        <>
          <PageHeader
            kicker={`${humanize(r.kind)} refund`}
            title={formatMoney(r.amountPaise, r.currency)}
            actions={<RefundActions refund={r} />}
          >
            <Link href="/admin/refunds" className="underline underline-offset-4">
              ← All refunds
            </Link>
          </PageHeader>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Request">
                <Stamp status={r.status} className="text-sm" />
              </CardHeader>
              <div className="px-5 py-2">
                <DetailList
                  items={[
                    ["Reason", humanize(r.reason)],
                    Boolean(r.note) && ["Customer note", r.note],
                    Boolean(r.decisionNote) && ["Decision note", r.decisionNote],
                    [
                      "Order",
                      r.orderId ? (
                        <Link key="o" href={`/admin/orders/${r.orderId}`} className="underline">
                          <Mono>{r.orderId}</Mono>
                        </Link>
                      ) : (
                        "—"
                      ),
                    ],
                    [
                      "Payment",
                      <Link key="p" href={`/admin/payments/${r.paymentId}`} className="underline">
                        <Mono>{r.paymentId}</Mono>
                      </Link>,
                    ],
                    ["Customer", <Mono key="c">{r.customerId}</Mono>],
                    ["Requested by", <Mono key="rb">{r.requestedBy ?? "system"}</Mono>],
                    ["Decided by", <Mono key="db">{r.decidedBy ?? "—"}</Mono>],
                    ["Requested", formatDateTime(r.createdAt)],
                    ["Decided", formatDateTime(r.decidedAt)],
                    ["Succeeded", formatDateTime(r.succeededAt)],
                    Boolean(r.failedAt) && ["Failed", formatDateTime(r.failedAt)],
                  ]}
                />
              </div>
            </Card>
            <div className="space-y-6">
              <Card tone="cobalt">
                <CardHeader title="At the provider" />
                <div className="px-5 py-2">
                  <DetailList
                    items={[
                      ["Provider", r.provider],
                      ["Provider status", humanize(r.providerStatus)],
                      ["Provider payment", <Mono key="pp">{r.providerPaymentId}</Mono>],
                      ["Provider refund", <Mono key="pr">{r.providerRefundId ?? "—"}</Mono>],
                      ["Submit attempts", r.submitAttempts],
                      ["Last submitted", formatDateTime(r.lastSubmittedAt)],
                      ["Last synced", formatDateTime(r.lastSyncedAt)],
                    ]}
                  />
                  {r.lastError && (
                    <p className="bg-tomato-soft border-tomato my-3 rounded-[3px] border-2 px-3 py-2 text-sm">
                      <span className="font-mono font-bold">{r.lastError.code ?? "error"}</span>:{" "}
                      {r.lastError.description ?? "no description"}
                    </p>
                  )}
                </div>
              </Card>
              <Card tone="marigold">
                <CardHeader title="How it splits in the ledger" />
                <div className="px-5 py-2">
                  <DetailList
                    items={[
                      ["Commission reversed", formatMoney(r.commissionReversalPaise, r.currency)],
                      ["GST reversed", formatMoney(r.taxReversalPaise, r.currency)],
                      ["From the seller", formatMoney(r.sellerAdjustmentPaise, r.currency)],
                    ]}
                  />
                  <p className="text-ink-soft pb-3 text-xs">Filled in when the refund succeeds.</p>
                </div>
              </Card>
            </div>
          </div>
        </>
      )}
    </QueryState>
  );
}
