"use client";

import type { CustomerOrder, RefundRequest } from "@/types/api";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectField, TextArea, TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useAction } from "@/hooks/use-action";
import { toPaise } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/http";
import { myRefundsApi } from "@/services/shop";

const REASONS: { value: RefundRequest["reason"]; label: string }[] = [
  { value: "CHANGED_MIND", label: "Changed my mind" },
  { value: "DAMAGED_OR_DEFECTIVE", label: "Damaged or defective" },
  { value: "NOT_AS_DESCRIBED", label: "Not as described" },
  { value: "NOT_RECEIVED", label: "Never arrived" },
  { value: "SERVICE_ISSUE", label: "Problem with the service" },
  { value: "DUPLICATE_PAYMENT", label: "Charged twice" },
  { value: "OTHER", label: "Something else" },
];

// ask the seller for money back. the server decides how much is left to refund.
export function RefundDialog({
  order,
  open,
  onClose,
}: {
  order: CustomerOrder;
  open: boolean;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<RefundRequest["reason"]>("CHANGED_MIND");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  // one key per request; a retry after an error reuses it
  const key = useRef<string | null>(null);

  const request = useAction(
    (body: RefundRequest) => {
      key.current ??= newIdempotencyKey();
      return myRefundsApi.request(body, key.current);
    },
    {
      success: "Refund requested. The seller will review it.",
      invalidate: [["orders"], ["refunds"]],
      onSuccess: () => {
        key.current = null;
        setAmount("");
        setNote("");
        onClose();
      },
    },
  );

  return (
    <Modal open={open} onClose={onClose} title={`Refund for ${order.orderNumber}`}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          request.mutate({
            orderId: order.id,
            reason,
            ...(amount ? { amountPaise: toPaise(amount) } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          });
        }}
      >
        <SelectField
          label="Why?"
          value={reason}
          options={REASONS}
          onChange={(event) => {
            key.current = null;
            setReason(event.target.value as RefundRequest["reason"]);
          }}
        />
        <TextField
          label="Amount (₹)"
          type="number"
          min="1"
          step="0.01"
          inputMode="decimal"
          value={amount}
          onChange={(event) => {
            key.current = null;
            setAmount(event.target.value);
          }}
          hint="Leave empty to refund everything that is left on the order."
        />
        <TextArea
          label="Note for the seller"
          maxLength={500}
          value={note}
          onChange={(event) => {
            key.current = null;
            setNote(event.target.value);
          }}
        />
        <div className="flex justify-end gap-2">
          <Button tone="paper" onClick={onClose}>
            Never mind
          </Button>
          <Button type="submit" tone="rose" busy={request.isPending}>
            Request refund
          </Button>
        </div>
      </form>
    </Modal>
  );
}
