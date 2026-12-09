"use client";

import type { CustomerOrder, Payment } from "@/types/api";
import Link from "next/link";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Card, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, ErrorState, Loading, QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney, humanize } from "@/lib/format";
import { checkoutApi, myOrdersApi, paymentApi } from "@/services/shop";

// one checkout can hold orders from several stores and is paid once
const groupByCheckout = (orders: readonly CustomerOrder[]) => {
  const groups = new Map<string, CustomerOrder[]>();
  for (const order of orders) {
    groups.set(order.checkoutId, [...(groups.get(order.checkoutId) ?? []), order]);
  }
  return [...groups.entries()];
};

// the checkout tells us which payment paid it, then we read that payment
const loadPayment = async (checkoutId: string): Promise<Payment | null> => {
  const checkout = await checkoutApi.get(checkoutId);
  return checkout.paymentId ? paymentApi.get(checkout.paymentId) : null;
};

function PaymentSlip({ orders, payment }: { orders: CustomerOrder[]; payment: Payment | null }) {
  return (
    <Card className="overflow-hidden">
      <div className="bg-paper-deep border-ink flex flex-wrap items-center justify-between gap-3 border-b-2 px-5 py-3">
        <div className="flex flex-wrap gap-2">
          {orders.map((order) => (
            <Link
              key={order.id}
              href={`/account/orders/${order.id}`}
              className="bg-card border-ink rounded-full border-2 px-2.5 py-0.5 font-mono text-[11px] font-bold hover:-rotate-2"
            >
              {order.orderNumber} · {order.storeName}
            </Link>
          ))}
        </div>
        {payment ? <Stamp status={payment.status} /> : <Stamp status="NONE" label="Not started" />}
      </div>
      {payment ? (
        <div className="grid gap-x-8 px-5 py-3 md:grid-cols-2">
          <DetailList
            items={[
              [
                "Amount",
                <strong key="a">{formatMoney(payment.amountPaise, payment.currency)}</strong>,
              ],
              ["Provider", humanize(payment.provider)],
              ["Method", payment.method ? humanize(payment.method) : "—"],
              ["Started", formatDateTime(payment.createdAt)],
            ]}
          />
          <DetailList
            items={[
              ["Captured", formatDateTime(payment.capturedAt)],
              payment.refundedPaise > 0 && [
                "Refunded",
                formatMoney(payment.refundedPaise, payment.currency),
              ],
              Boolean(payment.failedAt) && ["Failed", formatDateTime(payment.failedAt)],
              payment.lastError && [
                "Last error",
                <span key="e" className="text-tomato">
                  {payment.lastError.description ?? payment.lastError.code ?? "Unknown"}
                </span>,
              ],
            ]}
          />
        </div>
      ) : (
        <p className="text-ink-soft px-5 py-4 text-sm">No payment was started for this checkout.</p>
      )}
    </Card>
  );
}

export default function MyPaymentsPage() {
  const [page, setPage] = useState(1);
  const orders = useQuery({
    queryKey: ["orders", "mine", page, ""],
    queryFn: () => myOrdersApi.list({ page }),
  });
  const groups = groupByCheckout(orders.data?.items ?? []);
  const payments = useQueries({
    queries: groups.map(([checkoutId]) => ({
      queryKey: ["payments", "mine", "checkout", checkoutId],
      queryFn: () => loadPayment(checkoutId),
    })),
  });

  return (
    <>
      <PageHeader kicker="My Pocket" title="Payments">
        Each checkout is paid once, even when it holds orders from several stores. This page reads
        the payments behind the orders listed on the current page.
      </PageHeader>
      <QueryState query={orders}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="No payments yet">
              Payments show up after your first checkout.
            </EmptyState>
          ) : (
            <>
              <div className="space-y-5">
                {groups.map(([checkoutId, group], index) => {
                  const result = payments[index];
                  if (!result || result.isPending) return <Loading key={checkoutId} />;
                  if (result.error) return <ErrorState key={checkoutId} error={result.error} />;
                  return (
                    <PaymentSlip key={checkoutId} orders={group} payment={result.data ?? null} />
                  );
                })}
              </div>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>
    </>
  );
}
