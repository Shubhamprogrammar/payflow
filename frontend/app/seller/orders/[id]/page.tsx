"use client";

import type { SellerOrder } from "@/types/api";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { SellerGate } from "@/components/seller/seller-gate";
import { TypeTag } from "@/components/shop/product-card";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { formatBps, formatDateTime, formatMoney, shortId } from "@/lib/format";
import { sellingOrdersApi } from "@/services/seller";

// the order as a long till receipt, with the platform's cut printed on it
function Receipt({ order }: { order: SellerOrder }) {
  const money = (paise: number) => formatMoney(paise, order.currency);
  return (
    <div className="receipt border-ink border-x-2 border-t-2 px-6 pt-6 pb-10 font-mono text-sm">
      <p className="text-center text-xs tracking-[0.3em] uppercase">{order.storeName}</p>
      <p className="font-display mt-1 text-center text-2xl font-black">{order.orderNumber}</p>
      <p className="text-ink-soft text-center text-[11px]">{formatDateTime(order.createdAt)}</p>
      <div className="dotted-rule my-4" />
      <ul className="space-y-4">
        {order.items.map((item) => (
          <li key={item.id}>
            <div className="flex justify-between gap-4">
              <span className="font-bold">
                {item.quantity}× {item.title}
              </span>
              <span>{money(item.lineTotalPaise)}</span>
            </div>
            <div className="text-ink-soft mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              <TypeTag type={item.type} />
              {item.variantTitle && <span>{item.variantTitle}</span>}
              {item.sku && <span>{item.sku}</span>}
              {item.slotStart && <span>slot {formatDateTime(item.slotStart)}</span>}
              <span>@ {money(item.unitPricePaise)}</span>
              {item.discountPaise > 0 && <span>−{money(item.discountPaise)} coupon</span>}
            </div>
            <div className="text-ink-soft mt-1 grid grid-cols-3 gap-2 text-[11px]">
              <span>taxable {money(item.taxablePaise)}</span>
              <span>
                gst {formatBps(item.taxRateBps)} = {money(item.taxPaise)}
              </span>
              <span className="text-right">
                cut {formatBps(item.commissionBps)} = {money(item.commissionPaise)}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <div className="dotted-rule my-4" />
      <dl className="space-y-1">
        {[
          ["Items", money(order.totals.itemsSubtotalPaise)],
          order.totals.discountPaise > 0 && [
            `Coupon ${order.coupon?.code ?? ""}`,
            `−${money(order.totals.discountPaise)}`,
          ],
          ["Shipping", money(order.totals.shippingPaise)],
          ["Customer paid", money(order.totals.totalPaise)],
          ["  of which GST (held)", `−${money(order.totals.taxPaise)}`],
          ["  platform commission", `−${money(order.totals.commissionPaise)}`],
        ]
          .filter((row): row is [string, string] => Boolean(row))
          .map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="whitespace-pre">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <div className="border-ink mt-3 flex justify-between border-t-2 border-double pt-3 text-base font-bold">
        <span>YOU EARN</span>
        <span className="text-mint">{money(order.totals.sellerNetPaise)}</span>
      </div>
      {(order.refundedPaise > 0 || order.refundPendingPaise > 0) && (
        <p className="text-tomato mt-3 text-xs">
          Refunded {money(order.refundedPaise)}
          {order.refundPendingPaise > 0 && ` · ${money(order.refundPendingPaise)} pending`}
        </p>
      )}
      <p className="mt-6 text-center text-[11px] tracking-[0.3em]">✺ THANK YOU ✺</p>
    </div>
  );
}

function OrderDetail({ id }: { id: string }) {
  const query = useQuery({
    queryKey: ["seller", "orders", "detail", id],
    queryFn: () => sellingOrdersApi.get(id),
  });

  return (
    <QueryState query={query}>
      {(order) => (
        <>
          <Link href="/seller/orders" className="mb-4 inline-block text-sm font-bold underline">
            ← All orders
          </Link>
          <PageHeader
            kicker={order.storeName}
            title={order.orderNumber}
            actions={<Stamp status={order.status} className="text-sm" />}
          />
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <Receipt order={order} />
            <div className="space-y-6">
              <Card>
                <CardHeader title="Ship to" />
                <div className="px-5 py-4 text-sm">
                  {order.shippingAddress ? (
                    <address className="not-italic">
                      <p className="font-bold">{order.shippingAddress.name}</p>
                      <p>{order.shippingAddress.line1}</p>
                      {order.shippingAddress.line2 && <p>{order.shippingAddress.line2}</p>}
                      <p>
                        {order.shippingAddress.city}, {order.shippingAddress.state}{" "}
                        {order.shippingAddress.postalCode}
                      </p>
                      <p>{order.shippingAddress.country}</p>
                      <p className="mt-2 font-mono text-xs">☎ {order.shippingAddress.phone}</p>
                    </address>
                  ) : (
                    <p className="text-ink-soft">Nothing to post: downloads and services only.</p>
                  )}
                </div>
              </Card>
              <Card>
                <CardHeader title="Timeline" />
                <div className="px-5 py-2">
                  <DetailList
                    items={[
                      ["Placed", formatDateTime(order.createdAt)],
                      ["Paid", formatDateTime(order.paidAt)],
                      !!order.closedAt && ["Closed", formatDateTime(order.closedAt)],
                      !!order.refundedAt && ["Refunded", formatDateTime(order.refundedAt)],
                      [
                        "Customer",
                        <span key="c" className="font-mono">
                          {shortId(order.customerId)}
                        </span>,
                      ],
                      [
                        "Checkout",
                        <span key="k" className="font-mono">
                          {shortId(order.checkoutId)}
                        </span>,
                      ],
                    ]}
                  />
                </div>
              </Card>
              <Link
                href="/seller/refunds"
                className="text-cobalt block text-sm font-bold underline underline-offset-4"
              >
                Refund requests for your orders →
              </Link>
            </div>
          </div>
        </>
      )}
    </QueryState>
  );
}

export default function SellerOrderPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <SellerGate>
      <OrderDetail id={id} />
    </SellerGate>
  );
}
