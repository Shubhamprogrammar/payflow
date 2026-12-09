"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { BookingFile } from "@/components/shared/booking-file";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { QueryState } from "@/components/ui/states";
import { allBookingsApi } from "@/services/admin";

export default function AdminBookingPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: ["admin", "bookings", "one", id],
    queryFn: () => allBookingsApi.get(id),
  });

  return (
    <QueryState query={query}>
      {(booking) => (
        <>
          <PageHeader
            kicker="Market"
            title="Booking file"
            actions={
              <ButtonLink href={`/admin/orders/${booking.orderId}`} tone="marigold" size="sm">
                Open order →
              </ButtonLink>
            }
          >
            <Link href="/admin/bookings" className="underline underline-offset-4">
              ← The appointment book
            </Link>
          </PageHeader>
          <BookingFile booking={booking} ids />
        </>
      )}
    </QueryState>
  );
}
