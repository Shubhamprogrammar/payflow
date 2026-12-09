"use client";

import type { CustomerOrder, Refund } from "@/types/api";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DownloadButton } from "@/components/account/download-button";
import { OrderReceipt } from "@/components/account/order-receipt";
import { RefundDialog } from "@/components/account/refund-dialog";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDate, formatMoney, humanize } from "@/lib/format";
import { myOrdersApi, myRefundsApi } from "@/services/shop";

// refunds can be asked for on paid orders that still have money on them
const REFUNDABLE = new Set(["PAID", "PARTIALLY_REFUNDED"]);

function ItemAction({
  order,
  item,
}: {
  order: CustomerOrder;
  item: CustomerOrder["items"][number];
}) {
  const paid = REFUNDABLE.has(order.status);
  if (item.type === "DIGITAL" && paid)
    return <DownloadButton orderId={order.id} itemId={item.id} />;
  if (item.type === "SERVICE" && paid) {
    return (
      <Link href="/account/bookings" className="text-cobalt text-xs font-bold underline">
        Manage booking →
      </Link>
    );
  }
  return null;
}

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [refundOpen, setRefundOpen] = useState(false);
  const order = useQuery({
    queryKey: ["orders", "mine", "detail", id],
    queryFn: () => myOrdersApi.get(id),
  });
  const refunds = useQuery({
    queryKey: ["refunds", "mine", "order", id],
    queryFn: () => myRefundsApi.list({ orderId: id, limit: 50 }),
  });

  return (
    <QueryState query={order} loadingLabel="Finding your receipt…">
      {(data) => (
        <>
          <PageHeader
            kicker={`Order ${data.orderNumber}`}
            title={data.storeName}
            actions={
              <>
                <ButtonLink href="/account/orders" tone="paper" size="sm">
                  ← All orders
                </ButtonLink>
                {REFUNDABLE.has(data.status) && (
                  <Button tone="rose" size="sm" onClick={() => setRefundOpen(true)}>
                    Request refund
                  </Button>
                )}
              </>
            }
          >
            Placed {formatDate(data.createdAt)}. Prices include GST.
          </PageHeader>

          <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
            <OrderReceipt
              order={data}
              renderItemAction={(item) => <ItemAction order={data} item={item} />}
            />

            <Card>
              <CardHeader title="Refunds on this order" />
              <div className="p-4">
                <QueryState query={refunds}>
                  {(page) => (
                    <DataTable<Refund>
                      rows={page.items}
                      rowKey={(refund) => refund.id}
                      columns={[
                        { header: "Asked", cell: (refund) => formatDate(refund.createdAt) },
                        { header: "Reason", cell: (refund) => humanize(refund.reason) },
                        { header: "Status", cell: (refund) => <Stamp status={refund.status} /> },
                        {
                          header: "Amount",
                          align: "right",
                          cell: (refund) => formatMoney(refund.amountPaise, refund.currency),
                        },
                      ]}
                      empty={
                        <EmptyState title="No refunds">
                          If something is wrong, ask the seller for a refund.
                        </EmptyState>
                      }
                    />
                  )}
                </QueryState>
              </div>
            </Card>
          </div>

          <RefundDialog order={data} open={refundOpen} onClose={() => setRefundOpen(false)} />
        </>
      )}
    </QueryState>
  );
}
