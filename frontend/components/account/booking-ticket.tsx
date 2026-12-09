"use client";

import type { Booking } from "@/types/api";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TextArea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Stamp } from "@/components/ui/stamp";
import { SlotPicker } from "@/components/shop/slot-picker";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/cn";
import { formatDateTime, humanize } from "@/lib/format";
import { myBookingsApi } from "@/services/shop";

const day = new Intl.DateTimeFormat("en-IN", { day: "numeric" });
const month = new Intl.DateTimeFormat("en-IN", { month: "short" });
const weekday = new Intl.DateTimeFormat("en-IN", { weekday: "long" });
const time = new Intl.DateTimeFormat("en-IN", { timeStyle: "short" });

// a booking printed as an admission ticket: date stub on the left, details on the right
export function BookingTicket({
  booking,
  actions,
  compact,
  detailsHref,
}: {
  booking: Booking;
  actions?: ReactNode;
  compact?: boolean;
  detailsHref?: string;
}) {
  const start = new Date(booking.slotStart);
  const end = new Date(booking.slotEnd);
  return (
    <article className="drop-shadow-[4px_4px_0_var(--color-ink)]">
      <div className="ticket grid grid-cols-[88px_1fr] sm:grid-cols-[112px_1fr]">
        <div className="bg-rose border-ink flex flex-col items-center justify-center border-r-2 border-dashed px-2 py-4 text-center">
          <span className="font-mono text-[11px] font-bold tracking-widest uppercase">
            {month.format(start)}
          </span>
          <span className="font-display text-5xl leading-none font-black">{day.format(start)}</span>
          <span className="mt-1 font-mono text-[10px] tracking-wider uppercase">
            {time.format(start)}
          </span>
        </div>
        <div className="min-w-0 px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="font-display text-lg leading-tight font-bold">
              {booking.productTitle ?? "Booked service"}
            </p>
            <Stamp status={booking.status} />
          </div>
          <p className="text-ink-soft mt-1 text-sm">
            {weekday.format(start)}, {time.format(start)} – {time.format(end)}
          </p>
          {!compact && (
            <div className="text-ink-soft mt-2 space-y-0.5 font-mono text-[11px]">
              {booking.rescheduleCount > 0 && <p>Moved {booking.rescheduleCount}×</p>}
              {booking.history.map((move) => (
                <p key={move.at}>
                  ↻ {formatDateTime(move.fromStart)} → {formatDateTime(move.toStart)} by{" "}
                  {humanize(move.by)}
                </p>
              ))}
              {booking.cancelledAt && (
                <p>
                  Cancelled {formatDateTime(booking.cancelledAt)} by {humanize(booking.cancelledBy)}
                  {booking.cancelReason && ` · “${booking.cancelReason}”`}
                  {booking.refundId && " · refund started"}
                </p>
              )}
              {booking.completedAt && <p>Completed {formatDateTime(booking.completedAt)}</p>}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link
              href={`/account/orders/${booking.orderId}`}
              className="text-xs font-bold underline underline-offset-4"
            >
              View order
            </Link>
            {detailsHref && (
              <Link href={detailsHref} className="text-xs font-bold underline underline-offset-4">
                Details
              </Link>
            )}
            {actions}
          </div>
        </div>
      </div>
    </article>
  );
}

// cancel and reschedule buttons for a confirmed booking
export function BookingActions({ booking }: { booking: Booking }) {
  const [dialog, setDialog] = useState<"cancel" | "move" | null>(null);
  const [reason, setReason] = useState("");
  const [slot, setSlot] = useState<string | null>(null);
  const close = () => setDialog(null);
  const invalidate = [["bookings"], ["orders"], ["refunds"]] as const;

  const cancel = useAction(() => myBookingsApi.cancel(booking.id, reason.trim() || undefined), {
    success: (result) =>
      result.refundId ? "Booking cancelled. Your refund has started." : "Booking cancelled.",
    invalidate,
    onSuccess: close,
  });
  const move = useAction((slotStart: string) => myBookingsApi.reschedule(booking.id, slotStart), {
    success: "Booking moved",
    invalidate,
    onSuccess: () => {
      setSlot(null);
      close();
    },
  });

  if (booking.status !== "CONFIRMED") return null;
  return (
    <>
      <Button tone="paper" size="sm" onClick={() => setDialog("move")}>
        Reschedule
      </Button>
      <Button tone="danger" size="sm" onClick={() => setDialog("cancel")}>
        Cancel
      </Button>

      <Modal open={dialog === "cancel"} onClose={close} title="Cancel this booking?">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            cancel.mutate(undefined);
          }}
        >
          <p className="text-sm">
            Cancelling frees the slot. If there is money left on the line, it is refunded to you.
            Bookings close to their start time cannot be cancelled.
          </p>
          <TextArea
            label="Reason (optional)"
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button tone="paper" onClick={close}>
              Keep it
            </Button>
            <Button type="submit" tone="danger" busy={cancel.isPending}>
              Cancel booking
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={dialog === "move"} onClose={close} title="Pick a new time">
        <div className="space-y-4">
          <SlotPicker product={booking.productId} value={slot} onChange={setSlot} />
          <div
            className={cn(
              "flex items-center justify-end gap-2",
              slot && "border-ink border-t-2 border-dashed pt-4",
            )}
          >
            {slot && <span className="mr-auto text-sm font-bold">{formatDateTime(slot)}</span>}
            <Button tone="paper" onClick={close}>
              Back
            </Button>
            <Button
              tone="rose"
              disabled={!slot}
              busy={move.isPending}
              onClick={() => slot && move.mutate(slot)}
            >
              Move booking
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
