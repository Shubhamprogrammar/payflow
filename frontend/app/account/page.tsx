"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BookingTicket } from "@/components/account/booking-ticket";
import { MiniReceipt } from "@/components/account/order-receipt";
import { VerifyBanner } from "@/components/account/verify-banner";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Stat, StatGrid } from "@/components/ui/stat";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAuth } from "@/hooks/use-auth";
import { myBookingsApi, myOrdersApi, myRefundsApi } from "@/services/shop";

export default function AccountOverviewPage() {
  const { user } = useAuth();
  const orders = useQuery({
    queryKey: ["orders", "mine", 1, ""],
    queryFn: () => myOrdersApi.list({ page: 1 }),
  });
  const bookings = useQuery({
    queryKey: ["bookings", "mine", "upcoming", 1],
    queryFn: () => myBookingsApi.list({ when: "upcoming", limit: 5 }),
  });
  const openRefunds = useQuery({
    queryKey: ["refunds", "mine", "REQUESTED"],
    queryFn: () => myRefundsApi.list({ status: "REQUESTED", limit: 1 }),
  });

  const firstName = user?.name.split(" ")[0] ?? "friend";
  const nextBooking = bookings.data?.items[0];

  return (
    <>
      <PageHeader kicker="My Pocket" title={<>Hello, {firstName}.</>}>
        Everything you bought, booked and downloaded, in one pocket.
      </PageHeader>

      <VerifyBanner />

      <StatGrid className="lg:grid-cols-3">
        <Stat
          tone="cobalt"
          label="Orders"
          value={orders.data?.meta.total ?? "…"}
          note={<Link href="/account/orders">See them all →</Link>}
        />
        <Stat
          tone="rose"
          label="Upcoming bookings"
          value={bookings.data?.meta.total ?? "…"}
          note={<Link href="/account/bookings">Open the diary →</Link>}
        />
        <Stat
          tone="marigold"
          label="Refunds waiting"
          value={openRefunds.data?.meta.total ?? "…"}
          note={<Link href="/account/refunds">Track refunds →</Link>}
        />
      </StatGrid>

      <section className="mt-12">
        <div className="mb-5 flex items-end justify-between gap-3">
          <h2 className="font-display text-2xl font-black">Latest receipts</h2>
          <Link href="/account/orders" className="text-sm font-bold underline underline-offset-4">
            All orders
          </Link>
        </div>
        <QueryState query={orders}>
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState
                title="No receipts yet"
                action={
                  <ButtonLink href="/shop" tone="marigold">
                    Go shopping
                  </ButtonLink>
                }
              >
                Once you buy something, its receipt lands here.
              </EmptyState>
            ) : (
              <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
                {data.items.slice(0, 3).map((order, index) => (
                  <MiniReceipt key={order.id} order={order} index={index} />
                ))}
              </div>
            )
          }
        </QueryState>
      </section>

      <section className="mt-12">
        <h2 className="font-display mb-5 text-2xl font-black">Next on the calendar</h2>
        <QueryState query={bookings}>
          {() =>
            nextBooking ? (
              <BookingTicket booking={nextBooking} compact />
            ) : (
              <EmptyState
                title="Nothing booked"
                action={
                  <ButtonLink href="/shop?type=SERVICE" tone="rose">
                    Browse services
                  </ButtonLink>
                }
              >
                Classes, repairs and consultations you book show up as tickets here.
              </EmptyState>
            )
          }
        </QueryState>
      </section>
    </>
  );
}
