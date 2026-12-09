"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BookingActions, BookingTicket } from "@/components/account/booking-ticket";
import { ButtonLink } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, QueryState } from "@/components/ui/states";
import { myBookingsApi } from "@/services/shop";

type When = "UPCOMING" | "PAST";

export default function MyBookingsPage() {
  const [when, setWhen] = useState<When>("UPCOMING");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["bookings", "mine", when, page],
    queryFn: () =>
      myBookingsApi.list({ page, when: when === "UPCOMING" ? "upcoming" : "past", limit: 10 }),
  });

  return (
    <>
      <PageHeader kicker="My Pocket" title="Bookings">
        Your tickets for classes, sessions and repairs. You can move or cancel a confirmed booking
        until shortly before it starts.
      </PageHeader>
      <div className="mb-6">
        <Chips
          options={["PAST"] as const}
          value={when === "PAST" ? "PAST" : ""}
          allLabel="Upcoming"
          onChange={(value) => {
            setWhen(value === "PAST" ? "PAST" : "UPCOMING");
            setPage(1);
          }}
        />
      </div>
      <QueryState query={query} loadingLabel="Opening the diary…">
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              title={when === "UPCOMING" ? "Nothing coming up" : "No past bookings"}
              action={
                <ButtonLink href="/shop?type=SERVICE" tone="rose">
                  Browse services
                </ButtonLink>
              }
            />
          ) : (
            <>
              <div className="space-y-6">
                {data.items.map((booking) => (
                  <BookingTicket
                    key={booking.id}
                    booking={booking}
                    detailsHref={`/account/bookings/${booking.id}`}
                    actions={<BookingActions booking={booking} />}
                  />
                ))}
              </div>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>
    </>
  );
}
