"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { PaymentAttempts } from "@/components/admin/payment-attempts";
import { Mono } from "@/components/admin/toolbar";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatMoney, humanize } from "@/lib/format";
import { allPaymentsApi } from "@/services/admin";

export default function AdminPaymentPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: ["admin", "payments", id],
    queryFn: () => allPaymentsApi.get(id),
  });
  const reconcile = useAction(allPaymentsApi.reconcile, {
    success: (p) => `Asked the provider: ${humanize(p.status).toLowerCase()}`,
    invalidate: [["admin", "payments"]],
  });

  return (
    <QueryState query={query}>
      {(p) => (
        <>
          <PageHeader
            kicker={`Payment · ${p.provider}`}
            title={formatMoney(p.amountPaise, p.currency)}
            actions={
              <Button
                tone="cobalt"
                busy={reconcile.isPending}
                onClick={() => reconcile.mutate(p.id)}
              >
                Reconcile with provider
              </Button>
            }
          >
            <Link href="/admin/payments" className="underline underline-offset-4">
              ← All payments
            </Link>
          </PageHeader>

          <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
            <div className="space-y-6">
              <Card>
                <CardHeader title="The slip">
                  <Stamp status={p.status} className="text-sm" />
                </CardHeader>
                <div className="px-5 py-2">
                  <DetailList
                    items={[
                      ["Payment id", <Mono key="id">{p.id}</Mono>],
                      ["Checkout", <Mono key="c">{p.checkoutId}</Mono>],
                      ["Customer", <Mono key="u">{p.userId}</Mono>],
                      ["Method", humanize(p.method)],
                      ["Provider order", <Mono key="po">{p.providerOrderId ?? "—"}</Mono>],
                      [
                        "Captured payment",
                        <Mono key="cp">{p.capturedProviderPaymentId ?? "—"}</Mono>,
                      ],
                      ["Created", formatDateTime(p.createdAt)],
                      ["Authorized", formatDateTime(p.authorizedAt)],
                      ["Captured", formatDateTime(p.capturedAt)],
                      Boolean(p.failedAt) && ["Failed", formatDateTime(p.failedAt)],
                      Boolean(p.cancelledAt) && ["Cancelled", formatDateTime(p.cancelledAt)],
                      ["Refunded", formatMoney(p.refundedPaise, p.currency)],
                      ["Last reconciled", formatDateTime(p.lastReconciledAt)],
                    ]}
                  />
                  {p.lastError && (
                    <p className="bg-tomato-soft border-tomato my-3 rounded-[3px] border-2 px-3 py-2 text-sm">
                      <span className="font-mono font-bold">{p.lastError.code ?? "error"}</span>:{" "}
                      {p.lastError.description ?? "no description"}
                    </p>
                  )}
                </div>
              </Card>

              <Card tone="paper">
                <CardHeader title="Provider orders" />
                <ul className="divide-ink/20 divide-y divide-dashed px-5 py-2">
                  {p.providerOrders.length === 0 && (
                    <li className="py-3 text-sm">No provider order yet.</li>
                  )}
                  {p.providerOrders.map((order) => (
                    <li key={order.orderId} className="flex items-start justify-between gap-3 py-3">
                      <div className="text-sm">
                        <p className="font-bold">{order.provider}</p>
                        <Mono>{order.orderId}</Mono>
                        <p className="text-ink-soft text-xs">
                          opened {formatDateTime(order.createdAt)}
                          {order.abandonedAt && ` · abandoned ${formatDateTime(order.abandonedAt)}`}
                        </p>
                      </div>
                      <Stamp
                        status={order.status === "OPEN" ? "OPEN" : "CANCELLED"}
                        label={humanize(order.status)}
                      />
                    </li>
                  ))}
                </ul>
                <p className="text-ink-soft px-5 pb-4 text-xs">
                  An abandoned order is one the customer switched away from. Money that still
                  arrives there is never captured.
                </p>
              </Card>
            </div>

            <section>
              <h2 className="font-display mb-4 text-2xl font-black">Attempts</h2>
              <PaymentAttempts attempts={p.attempts} />
            </section>
          </div>
        </>
      )}
    </QueryState>
  );
}
