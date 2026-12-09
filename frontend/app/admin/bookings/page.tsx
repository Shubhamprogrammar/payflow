"use client";

import type { Booking, BookingStatus } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { Mono, Toolbar, ToolbarLabel } from "@/components/admin/toolbar";
import { SlotPicker } from "@/components/shop/slot-picker";
import { Button } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { BareInput } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatTime, humanize } from "@/lib/format";
import { allBookingsApi } from "@/services/admin";

const STATUSES: BookingStatus[] = [
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
  "NO_SHOW",
  "HELD",
  "RELEASED",
];

const EMPTY = { sellerId: "", customerId: "", productId: "" };

export default function AdminBookingsPage() {
  const [status, setStatus] = useState<BookingStatus | "">("");
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState(EMPTY);
  const [ids, setIds] = useState(EMPTY);
  const [cancelFor, setCancelFor] = useState<Booking | null>(null);
  const [moveFor, setMoveFor] = useState<Booking | null>(null);
  const [slot, setSlot] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["admin", "bookings", status, page, ids],
    queryFn: () =>
      allBookingsApi.list({
        page,
        status: status || undefined,
        sellerId: ids.sellerId || undefined,
        customerId: ids.customerId || undefined,
        productId: ids.productId || undefined,
      }),
  });
  const invalidate = [["admin", "bookings"]] as const;
  const complete = useAction(allBookingsApi.complete, { success: "Marked completed", invalidate });
  const noShow = useAction(allBookingsApi.noShow, { success: "Marked no-show", invalidate });
  const cancel = useAction(
    ({ id, reason }: { id: string; reason: string }) =>
      allBookingsApi.cancel(id, reason || undefined),
    {
      success: (b) => (b.refundId ? "Cancelled and refunded" : "Cancelled"),
      invalidate,
      onSuccess: () => setCancelFor(null),
    },
  );
  const reschedule = useAction(
    ({ id, slotStart }: { id: string; slotStart: string }) =>
      allBookingsApi.reschedule(id, slotStart),
    {
      success: "Booking moved",
      invalidate,
      onSuccess: () => {
        setMoveFor(null);
        setSlot(null);
      },
    },
  );

  return (
    <>
      <PageHeader kicker="Market" title="The appointment book">
        Every booking, newest slot first. Admins also see holds from open checkouts.
      </PageHeader>
      <div className="mb-4">
        <Chips
          options={STATUSES}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </div>
      <Toolbar>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setIds({
              sellerId: draft.sellerId.trim(),
              customerId: draft.customerId.trim(),
              productId: draft.productId.trim(),
            });
            setPage(1);
          }}
        >
          {(["sellerId", "customerId", "productId"] as const).map((field) => (
            <ToolbarLabel key={field} label={field.replace("Id", " id")}>
              <BareInput
                value={draft[field]}
                onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                className="w-52 font-mono text-xs"
              />
            </ToolbarLabel>
          ))}
          <Button type="submit" size="sm">
            Filter
          </Button>
        </form>
      </Toolbar>

      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(b) => b.id}
              empty={<EmptyState title="No bookings match" />}
              columns={[
                {
                  header: "Slot",
                  cell: (b) => (
                    <div>
                      <Link href={`/admin/bookings/${b.id}`} className="font-bold hover:underline">
                        {formatDateTime(b.slotStart)}
                      </Link>
                      <p className="text-ink-soft font-mono text-[11px]">
                        until {formatTime(b.slotEnd)}
                        {b.rescheduleCount > 0 && ` · moved ${b.rescheduleCount}×`}
                      </p>
                    </div>
                  ),
                },
                {
                  header: "Service",
                  cell: (b) => (
                    <div>
                      <p className="font-semibold">{b.productTitle ?? "Service"}</p>
                      <p className="text-ink-soft text-xs">
                        customer <Mono>{b.customerId.slice(-8)}</Mono>
                      </p>
                    </div>
                  ),
                },
                {
                  header: "Status",
                  cell: (b) => (
                    <div>
                      <Stamp status={b.status} />
                      {b.cancelledBy && (
                        <p className="text-ink-soft mt-1 text-xs">
                          by {humanize(b.cancelledBy).toLowerCase()}
                          {b.refundId && " · refunded"}
                        </p>
                      )}
                    </div>
                  ),
                },
                {
                  header: "Actions",
                  align: "right",
                  cell: (b) =>
                    b.status === "CONFIRMED" ? (
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          tone="mint"
                          busy={complete.isPending && complete.variables === b.id}
                          onClick={() => complete.mutate(b.id)}
                        >
                          Done
                        </Button>
                        <Button
                          size="sm"
                          tone="marigold"
                          busy={noShow.isPending && noShow.variables === b.id}
                          onClick={() => noShow.mutate(b.id)}
                        >
                          No-show
                        </Button>
                        <Button size="sm" tone="paper" onClick={() => setMoveFor(b)}>
                          Move
                        </Button>
                        <Button size="sm" tone="danger" onClick={() => setCancelFor(b)}>
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <span className="text-ink-faint text-xs">—</span>
                    ),
                },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>

      <ReasonDialog
        open={Boolean(cancelFor)}
        title="Cancel booking"
        hint="Optional. The customer is refunded in full."
        required={false}
        confirm="Cancel booking"
        busy={cancel.isPending}
        onClose={() => setCancelFor(null)}
        onSubmit={(reason) => cancelFor && cancel.mutate({ id: cancelFor.id, reason })}
      />

      <Modal
        open={Boolean(moveFor)}
        onClose={() => {
          setMoveFor(null);
          setSlot(null);
        }}
        title={`Move ${moveFor?.productTitle ?? "booking"}`}
      >
        {moveFor && (
          <div className="space-y-4">
            <p className="text-sm">
              Now: <span className="font-bold">{formatDateTime(moveFor.slotStart)}</span>
            </p>
            <SlotPicker product={moveFor.productId} value={slot} onChange={setSlot} />
            <div className="flex justify-end">
              <Button
                tone="ink"
                disabled={!slot}
                busy={reschedule.isPending}
                onClick={() => slot && reschedule.mutate({ id: moveFor.id, slotStart: slot })}
              >
                Move to this slot
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
