"use client";

import type { Booking, BookingStatus } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { SlotPicker } from "@/components/shop/slot-picker";
import { Button } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { TextArea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/cn";
import { formatDateTime, formatTime, humanize, shortId } from "@/lib/format";
import { sellingBookingsApi } from "@/services/seller";

const STATUSES: readonly BookingStatus[] = ["CONFIRMED", "COMPLETED", "NO_SHOW", "CANCELLED"];
const invalidate = [["seller", "bookings"]] as const;

type Dialog = { booking: Booking; kind: "cancel" | "reschedule" };

const day = new Intl.DateTimeFormat("en-IN", { day: "numeric" });
const month = new Intl.DateTimeFormat("en-IN", { month: "short" });
const weekday = new Intl.DateTimeFormat("en-IN", { weekday: "long" });

function CancelForm({ booking, onDone }: { booking: Booking; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const cancel = useAction(
    () => sellingBookingsApi.cancel(booking.id, reason.trim() || undefined),
    {
      success: "Booking cancelled and refunded",
      invalidate,
      onSuccess: onDone,
    },
  );
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        cancel.mutate(undefined);
      }}
    >
      <p className="text-sm">
        The customer gets a full refund for this booking and the slot opens up again.
      </p>
      <TextArea
        label="Reason (optional, the customer sees it)"
        value={reason}
        maxLength={500}
        onChange={(event) => setReason(event.target.value)}
      />
      <Button type="submit" tone="danger" busy={cancel.isPending}>
        Cancel booking
      </Button>
    </form>
  );
}

function RescheduleForm({ booking, onDone }: { booking: Booking; onDone: () => void }) {
  const [slot, setSlot] = useState<string | null>(null);
  const move = useAction(
    (slotStart: string) => sellingBookingsApi.reschedule(booking.id, slotStart),
    {
      success: "Booking moved",
      invalidate,
      onSuccess: onDone,
    },
  );
  return (
    <div className="space-y-4">
      <p className="text-sm">
        Now: <span className="font-bold">{formatDateTime(booking.slotStart)}</span>. Moves you make
        do not use up the customer&apos;s own reschedules.
      </p>
      <SlotPicker product={booking.productId} value={slot} onChange={setSlot} />
      <Button
        tone="cobalt"
        disabled={!slot}
        busy={move.isPending}
        onClick={() => slot && move.mutate(slot)}
      >
        Move to {slot ? formatDateTime(slot) : "…"}
      </Button>
    </div>
  );
}

function Ticket({
  booking,
  index,
  onDialog,
}: {
  booking: Booking;
  index: number;
  onDialog: (dialog: Dialog) => void;
}) {
  const complete = useAction(() => sellingBookingsApi.complete(booking.id), {
    success: "Marked done",
    invalidate,
  });
  const noShow = useAction(() => sellingBookingsApi.noShow(booking.id), {
    success: "Marked as no-show",
    invalidate,
  });
  const start = new Date(booking.slotStart);
  const confirmed = booking.status === "CONFIRMED";

  return (
    <li
      className={cn(
        "ticket shadow-print grid grid-cols-[88px_1fr] sm:grid-cols-[104px_1fr_auto]",
        index % 2 ? "rotate-[0.3deg]" : "-rotate-[0.3deg]",
      )}
    >
      <div
        className={cn(
          "border-ink flex flex-col items-center justify-center border-r-2 border-dashed py-4 pl-3",
          confirmed ? "bg-rose" : "bg-paper-deep",
        )}
      >
        <span className="font-mono text-[10px] font-bold uppercase">{month.format(start)}</span>
        <span className="font-display text-4xl leading-none font-black">{day.format(start)}</span>
        <span className="font-mono text-[11px]">{formatTime(booking.slotStart)}</span>
      </div>
      <div className="min-w-0 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-display text-lg font-bold">{booking.productTitle ?? "Service"}</p>
          <Stamp status={booking.status} />
        </div>
        <p className="text-ink-soft text-sm">
          {weekday.format(start)} · {formatTime(booking.slotStart)}–{formatTime(booking.slotEnd)}
        </p>
        <p className="mt-1 font-mono text-[11px]">
          guest {shortId(booking.customerId)} ·{" "}
          <Link href={`/seller/orders/${booking.orderId}`} className="underline">
            order {shortId(booking.orderId)}
          </Link>
          {booking.rescheduleCount > 0 && ` · moved ${booking.rescheduleCount}×`} ·{" "}
          <Link href={`/seller/bookings/${booking.id}`} className="underline">
            details
          </Link>
        </p>
        {booking.cancelReason && (
          <p className="mt-1 text-xs">
            Cancelled by {humanize(booking.cancelledBy)}: {booking.cancelReason}
          </p>
        )}
      </div>
      {confirmed && (
        <div className="col-span-2 flex flex-wrap items-center gap-2 px-5 pb-4 sm:col-span-1 sm:flex-col sm:items-stretch sm:justify-center sm:py-4 sm:pr-6">
          <Button
            tone="mint"
            size="sm"
            busy={complete.isPending}
            onClick={() => complete.mutate(undefined)}
          >
            Done
          </Button>
          <Button
            tone="paper"
            size="sm"
            busy={noShow.isPending}
            onClick={() => noShow.mutate(undefined)}
          >
            No-show
          </Button>
          <Button tone="paper" size="sm" onClick={() => onDialog({ booking, kind: "reschedule" })}>
            Move
          </Button>
          <Button tone="ghost" size="sm" onClick={() => onDialog({ booking, kind: "cancel" })}>
            Cancel
          </Button>
        </div>
      )}
    </li>
  );
}

function Bookings() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<BookingStatus | "">("CONFIRMED");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const query = useQuery({
    queryKey: ["seller", "bookings", "list", page, status],
    queryFn: () => sellingBookingsApi.list({ page, status: status || undefined }),
  });

  return (
    <>
      <PageHeader kicker="Bookings" title="The appointment book">
        Mark a session done once it has started, or a no-show once it has ended. Cancelling refunds
        the customer in full.
      </PageHeader>
      <div className="mb-5">
        <Chips
          options={STATUSES}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </div>
      <QueryState query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="Empty diary">Bookings for your services appear here.</EmptyState>
          ) : (
            <>
              <ul className="space-y-5">
                {data.items.map((booking, index) => (
                  <Ticket key={booking.id} booking={booking} index={index} onDialog={setDialog} />
                ))}
              </ul>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>
      <Modal
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog?.kind === "cancel" ? "Cancel booking" : "Move booking"}
      >
        {dialog?.kind === "cancel" && (
          <CancelForm
            key={dialog.booking.id}
            booking={dialog.booking}
            onDone={() => setDialog(null)}
          />
        )}
        {dialog?.kind === "reschedule" && (
          <RescheduleForm
            key={dialog.booking.id}
            booking={dialog.booking}
            onDone={() => setDialog(null)}
          />
        )}
      </Modal>
    </>
  );
}

export default function SellerBookingsPage() {
  return (
    <SellerGate>
      <Bookings />
    </SellerGate>
  );
}
