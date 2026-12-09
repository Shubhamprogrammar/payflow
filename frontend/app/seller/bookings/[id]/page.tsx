"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { SellerGate } from "@/components/seller/seller-gate";
import { BookingFile } from "@/components/shared/booking-file";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { QueryState } from "@/components/ui/states";
import { sellingBookingsApi } from "@/services/seller";

function BookingPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: ["seller", "bookings", "one", id],
    queryFn: () => sellingBookingsApi.get(id),
  });

  return (
    <QueryState query={query}>
      {(booking) => (
        <>
          <PageHeader
            kicker="Bookings"
            title="Booking file"
            actions={
              <ButtonLink href={`/seller/orders/${booking.orderId}`} tone="marigold" size="sm">
                Open order →
              </ButtonLink>
            }
          >
            <Link href="/seller/bookings" className="underline underline-offset-4">
              ← The appointment book
            </Link>
          </PageHeader>
          <BookingFile booking={booking} ids />
        </>
      )}
    </QueryState>
  );
}

export default function SellerBookingPage() {
  return (
    <SellerGate>
      <BookingPage />
    </SellerGate>
  );
}
