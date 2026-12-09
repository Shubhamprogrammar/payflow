"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { IssueRefundDialog } from "@/components/admin/issue-refund-dialog";
import { Mono } from "@/components/admin/toolbar";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatBps, formatDateTime, formatMoney, formatTime, humanize } from "@/lib/format";
import { allOrdersApi, allPaymentsApi, allRefundsApi } from "@/services/admin";

export default function AdminOrderPage() {
  const { id } = useParams<{ id: string }>();
  const [refundOpen, setRefundOpen] = useState(false);
  const order = useQuery({
    queryKey: ["admin", "orders", id],
    queryFn: () => allOrdersApi.get(id),
  });
  const checkoutId = order.data?.checkoutId;
  const payments = useQuery({
    queryKey: ["admin", "payments", "checkout", checkoutId],
    queryFn: () => allPaymentsApi.list({ checkoutId, limit: 5 }),
    enabled: Boolean(checkoutId),
  });
  const refunds = useQuery({
    queryKey: ["admin", "refunds", "order", id],
    queryFn: () => allRefundsApi.list({ orderId: id, limit: 50 }),
  });

  return (
    <QueryState query={order}>
      {(o) => {
        const refundable = o.status === "PAID" || o.status === "PARTIALLY_REFUNDED";
        return (
          <>
            <PageHeader
              kicker={`Order · ${o.storeName}`}
              title={<span className="font-mono">{o.orderNumber}</span>}
              actions={
                refundable && (
                  <Button tone="danger" onClick={() => setRefundOpen(true)}>
                    Issue refund
                  </Button>
                )
              }
            >
              <Link href="/admin/orders" className="underline underline-offset-4">
                ← All orders
              </Link>
            </PageHeader>

            <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
              <div className="receipt border-ink border-x-2 border-t-2 px-6 pt-5 pb-10">
                <div className="flex items-center justify-between">
                  <p className="font-mono text-xs tracking-widest uppercase">Itemised slip</p>
                  <Stamp status={o.status} className="text-sm" />
                </div>
                <div className="dotted-rule my-4" />
                <ul className="space-y-4">
                  {o.items.map((item) => (
                    <li key={item.id} className="text-sm">
                      <div className="flex justify-between gap-4">
                        <p className="font-bold">
                          {item.quantity} × {item.title}
                          {item.variantTitle && (
                            <span className="text-ink-soft font-normal">
                              {" "}
                              · {item.variantTitle}
                            </span>
                          )}
                        </p>
                        <p className="font-bold tabular-nums">
                          {formatMoney(item.lineTotalPaise, o.currency)}
                        </p>
                      </div>
                      <p className="text-ink-soft mt-0.5 font-mono text-[11px]">
                        {humanize(item.type)}
                        {item.sku && ` · ${item.sku}`}
                        {item.slotStart &&
                          ` · ${formatDateTime(item.slotStart)}–${formatTime(item.slotEnd)}`}
                        {` · unit ${formatMoney(item.unitPricePaise, o.currency)}`}
                        {item.discountPaise > 0 &&
                          ` · −${formatMoney(item.discountPaise, o.currency)} off`}
                      </p>
                      <p className="text-ink-soft font-mono text-[11px]">
                        taxable {formatMoney(item.taxablePaise, o.currency)} · gst{" "}
                        {formatBps(item.taxRateBps)} = {formatMoney(item.taxPaise, o.currency)} ·
                        commission {formatBps(item.commissionBps)} ={" "}
                        {formatMoney(item.commissionPaise, o.currency)}
                      </p>
                    </li>
                  ))}
                </ul>
                <div className="dotted-rule my-4" />
                <DetailList
                  items={[
                    ["Items", formatMoney(o.totals.itemsSubtotalPaise, o.currency)],
                    o.totals.discountPaise > 0 && [
                      `Discount${o.coupon ? ` (${o.coupon.code})` : ""}`,
                      `−${formatMoney(o.totals.discountPaise, o.currency)}`,
                    ],
                    ["Shipping", formatMoney(o.totals.shippingPaise, o.currency)],
                    ["GST inside", formatMoney(o.totals.taxPaise, o.currency)],
                    [
                      "Customer paid",
                      <span key="t" className="font-display text-xl font-black">
                        {formatMoney(o.totals.totalPaise, o.currency)}
                      </span>,
                    ],
                    ["Commission", formatMoney(o.totals.commissionPaise, o.currency)],
                    [
                      "Seller net",
                      <span key="n" className="font-bold">
                        {formatMoney(o.totals.sellerNetPaise, o.currency)}
                      </span>,
                    ],
                    ["Refunded", formatMoney(o.refundedPaise, o.currency)],
                    o.refundPendingPaise > 0 && [
                      "Refund pending",
                      formatMoney(o.refundPendingPaise, o.currency),
                    ],
                  ]}
                />
              </div>

              <div className="space-y-6">
                <Card>
                  <CardHeader title="Parties & times" />
                  <div className="px-5 py-2">
                    <DetailList
                      items={[
                        ["Customer", <Mono key="c">{o.customerId}</Mono>],
                        [
                          "Seller",
                          <Link key="s" href={`/admin/sellers/${o.sellerId}`} className="underline">
                            <Mono>{o.sellerId}</Mono>
                          </Link>,
                        ],
                        ["Store", <Mono key="st">{o.storeId}</Mono>],
                        ["Checkout", <Mono key="ch">{o.checkoutId}</Mono>],
                        ["Placed", formatDateTime(o.createdAt)],
                        ["Paid", formatDateTime(o.paidAt)],
                        ["Closed", formatDateTime(o.closedAt)],
                      ]}
                    />
                    {o.shippingAddress && (
                      <address className="text-ink-soft border-ink/30 mt-2 border-t border-dashed pt-3 text-sm not-italic">
                        <span className="text-ink font-bold">{o.shippingAddress.name}</span> ·{" "}
                        {o.shippingAddress.phone}
                        <br />
                        {o.shippingAddress.line1}
                        {o.shippingAddress.line2 && `, ${o.shippingAddress.line2}`}
                        <br />
                        {o.shippingAddress.city}, {o.shippingAddress.state}{" "}
                        {o.shippingAddress.postalCode}, {o.shippingAddress.country}
                      </address>
                    )}
                  </div>
                </Card>

                <Card tone="cobalt">
                  <CardHeader title="Payment" />
                  <div className="p-5">
                    <QueryState query={payments}>
                      {(data) =>
                        data.items.length === 0 ? (
                          <p className="text-sm">No payment was started.</p>
                        ) : (
                          <ul className="space-y-2">
                            {data.items.map((p) => (
                              <li key={p.id}>
                                <Link
                                  href={`/admin/payments/${p.id}`}
                                  className="flex items-center justify-between gap-3 text-sm font-bold hover:underline"
                                >
                                  <span>
                                    {p.provider} · {formatMoney(p.amountPaise, p.currency)}
                                  </span>
                                  <Stamp status={p.status} />
                                </Link>
                              </li>
                            ))}
                          </ul>
                        )
                      }
                    </QueryState>
                  </div>
                </Card>

                <Card tone="rose">
                  <CardHeader title="Refunds" />
                  <div className="p-5">
                    <QueryState query={refunds}>
                      {(data) =>
                        data.items.length === 0 ? (
                          <EmptyState title="No refunds" className="py-6" />
                        ) : (
                          <ul className="space-y-2">
                            {data.items.map((r) => (
                              <li key={r.id}>
                                <Link
                                  href={`/admin/refunds/${r.id}`}
                                  className="flex items-center justify-between gap-3 text-sm hover:underline"
                                >
                                  <span>
                                    <span className="font-bold">
                                      {formatMoney(r.amountPaise, r.currency)}
                                    </span>{" "}
                                    · {humanize(r.reason)}
                                  </span>
                                  <Stamp status={r.status} />
                                </Link>
                              </li>
                            ))}
                          </ul>
                        )
                      }
                    </QueryState>
                  </div>
                </Card>
              </div>
            </div>

            <IssueRefundDialog
              open={refundOpen}
              onClose={() => setRefundOpen(false)}
              orderId={o.id}
              currency={o.currency}
            />
          </>
        );
      }}
    </QueryState>
  );
}
