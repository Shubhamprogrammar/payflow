"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { TotalsLines } from "@/components/checkout/receipt";
import { useRequireAuth } from "@/components/layout/dashboard-shell";
import { ButtonLink } from "@/components/ui/button";
import { Stamp } from "@/components/ui/stamp";
import { ErrorState, Loading } from "@/components/ui/states";
import { formatDateTime, formatMoney } from "@/lib/format";
import { checkoutApi } from "@/services/shop";

export default function CheckoutDonePage() {
  const state = useRequireAuth();
  const { id } = useParams<{ id: string }>();
  const checkout = useQuery({
    queryKey: ["checkout", id],
    queryFn: () => checkoutApi.get(id),
    enabled: state.status === "signed-in",
    // keep asking until the server says it is paid
    refetchInterval: (query) => (query.state.data?.status === "PENDING_PAYMENT" ? 3000 : false),
  });

  if (state.status !== "signed-in" || checkout.isPending) return <Loading />;
  if (checkout.error || !checkout.data) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-14">
        <ErrorState error={checkout.error} />
      </div>
    );
  }

  const data = checkout.data;
  const paid = data.status === "PAID";

  return (
    <div className="mx-auto max-w-2xl px-4 py-14 sm:px-6">
      <div className="relative">
        <div className="receipt px-6 pt-8 pb-14 sm:px-10">
          <p className="text-center font-mono text-xs font-bold tracking-[0.3em] uppercase">
            PayFlow bazaar
          </p>
          <h1 className="font-display mt-2 text-center text-6xl font-black italic">
            {paid ? "Thank you!" : "Almost there…"}
          </h1>
          <p className="text-ink-soft mt-2 text-center text-sm">
            {paid
              ? `Paid ${formatDateTime(data.paidAt)}. Each stall has your order.`
              : "We are still confirming your payment with the provider."}
          </p>
          {!paid && <Loading label="Waiting for the bank…" className="py-6" />}

          <div className="dotted-rule my-6" />
          <ul className="space-y-4">
            {data.orders.map((order) => (
              <li key={order.id} className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <Link
                    href={`/account/orders/${order.id}`}
                    className="font-display text-lg font-bold hover:underline"
                  >
                    {order.storeName}
                  </Link>
                  <p className="text-ink-faint font-mono text-xs">
                    {order.orderNumber} · {order.items.length} item(s)
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="font-mono text-sm">
                    {formatMoney(order.totals.totalPaise, order.currency)}
                  </span>
                  <Stamp status={order.status} />
                </div>
              </li>
            ))}
          </ul>
          <div className="dotted-rule my-6" />
          <TotalsLines totals={data.totals} currency={data.currency} big />
        </div>
        {paid && (
          <span
            aria-hidden
            className="border-mint text-mint absolute top-10 right-4 rotate-12 rounded-[3px] border-4 border-double px-3 py-1 font-mono text-2xl font-bold tracking-widest uppercase opacity-80"
          >
            Paid
          </span>
        )}
      </div>

      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <ButtonLink href="/account/orders" tone="ink">
          My orders
        </ButtonLink>
        <ButtonLink href="/shop" tone="marigold">
          Keep browsing
        </ButtonLink>
      </div>
    </div>
  );
}
