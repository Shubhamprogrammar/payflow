import type { Booking } from "@/types/api";
import type { ReactNode } from "react";
import { Mono } from "@/components/admin/toolbar";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { Stamp } from "@/components/ui/stamp";
import { formatDateTime, formatTime, humanize } from "@/lib/format";

// one booking written out in full: the slot, every move and how it ended.
// "ids" also prints the raw ids (seller and admin pages).
export function BookingFile({
  booking,
  ids,
  children,
}: {
  booking: Booking;
  ids?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1.3fr_1fr]">
      <Card>
        <CardHeader title={booking.productTitle ?? "Booked service"}>
          <Stamp status={booking.status} />
        </CardHeader>
        <div className="px-5 py-3">
          <DetailList
            items={[
              ["Starts", formatDateTime(booking.slotStart)],
              ["Ends", formatTime(booking.slotEnd)],
              ["Booked", formatDateTime(booking.createdAt)],
              Boolean(booking.confirmedAt) && ["Confirmed", formatDateTime(booking.confirmedAt)],
              Boolean(booking.completedAt) && [
                "Completed",
                `${formatDateTime(booking.completedAt)} by ${humanize(booking.completedBy)}`,
              ],
              Boolean(booking.noShowAt) && ["No-show", formatDateTime(booking.noShowAt)],
              Boolean(booking.cancelledAt) && [
                "Cancelled",
                `${formatDateTime(booking.cancelledAt)} by ${humanize(booking.cancelledBy)}`,
              ],
              Boolean(booking.cancelReason) && ["Reason", booking.cancelReason],
              Boolean(booking.cancelledAt) && ["Refund", booking.refundId ? "Started" : "None"],
              ids && ["Booking id", <Mono key="b">{booking.id}</Mono>],
              ids && ["Customer id", <Mono key="c">{booking.customerId}</Mono>],
              ids && ["Seller id", <Mono key="s">{booking.sellerId}</Mono>],
              ids && ["Product id", <Mono key="p">{booking.productId}</Mono>],
            ]}
          />
        </div>
      </Card>
      <div className="space-y-6">
        <Card tone="paper">
          <CardHeader title={`Moved ${booking.rescheduleCount}×`} />
          <div className="px-5 py-3 text-sm">
            {booking.history.length === 0 ? (
              <p className="text-ink-soft">This booking was never moved.</p>
            ) : (
              <ul className="space-y-2 font-mono text-xs">
                {booking.history.map((move) => (
                  <li key={move.at}>
                    {formatDateTime(move.fromStart)} → {formatDateTime(move.toStart)}
                    <span className="text-ink-soft">
                      {" "}
                      · by {humanize(move.by)} on {formatDateTime(move.at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
        {children}
      </div>
    </div>
  );
}
