"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { BookingActions, BookingTicket } from "@/components/account/booking-ticket";
import { BookingFile } from "@/components/shared/booking-file";
import { PageHeader } from "@/components/ui/page-header";
import { QueryState } from "@/components/ui/states";
import { myBookingsApi } from "@/services/shop";

export default function MyBookingPage() {
  const { id } = useParams<{ id: string }>();
  // the key starts with "bookings" so cancel / reschedule refresh this page too
  const query = useQuery({
    queryKey: ["bookings", "mine", "one", id],
    queryFn: () => myBookingsApi.get(id),
  });

  return (
    <QueryState query={query} loadingLabel="Finding your ticket…">
      {(booking) => (
        <>
          <PageHeader kicker="My Pocket" title="Your ticket">
            <Link href="/account/bookings" className="underline underline-offset-4">
              ← All bookings
            </Link>
          </PageHeader>
          <div className="space-y-8">
            <BookingTicket
              booking={booking}
              compact
              actions={<BookingActions booking={booking} />}
            />
            <BookingFile booking={booking} />
          </div>
        </>
      )}
    </QueryState>
  );
}
