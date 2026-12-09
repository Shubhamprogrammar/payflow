"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatMoney, humanize } from "@/lib/format";
import { myRefundsApi } from "@/services/shop";

export default function MyRefundPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: ["refunds", "mine", "one", id],
    queryFn: () => myRefundsApi.get(id),
  });
  const cancel = useAction(() => myRefundsApi.cancel(id), {
    success: "Refund request withdrawn",
    invalidate: [["refunds"], ["orders"]],
  });

  return (
    <QueryState query={query}>
      {(refund) => (
        <>
          <PageHeader
            kicker="My Pocket"
            title={`Refund of ${formatMoney(refund.amountPaise, refund.currency)}`}
            actions={
              refund.orderId && (
                <ButtonLink href={`/account/orders/${refund.orderId}`} tone="marigold" size="sm">
                  Open order →
                </ButtonLink>
              )
            }
          >
            <Link href="/account/refunds" className="underline underline-offset-4">
              ← All refunds
            </Link>
          </PageHeader>
          <Card className="max-w-2xl">
            <CardHeader title="Refund request">
              <Stamp status={refund.status} />
            </CardHeader>
            <div className="px-5 py-3">
              <DetailList
                items={[
                  ["Amount", formatMoney(refund.amountPaise, refund.currency)],
                  ["Reason", humanize(refund.reason)],
                  Boolean(refund.note) && ["Your note", refund.note],
                  ["Asked", formatDateTime(refund.createdAt)],
                  Boolean(refund.decidedAt) && ["Decided", formatDateTime(refund.decidedAt)],
                  Boolean(refund.decisionNote) && ["Seller said", refund.decisionNote],
                  Boolean(refund.succeededAt) && ["Paid back", formatDateTime(refund.succeededAt)],
                  Boolean(refund.failedAt) && ["Failed", formatDateTime(refund.failedAt)],
                ]}
              />
              {refund.status === "REQUESTED" && (
                <div className="mt-4 flex justify-end">
                  <Button
                    tone="paper"
                    size="sm"
                    busy={cancel.isPending}
                    onClick={() => cancel.mutate(undefined)}
                  >
                    Withdraw request
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </>
      )}
    </QueryState>
  );
}
