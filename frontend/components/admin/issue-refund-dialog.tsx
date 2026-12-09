"use client";

import type { RefundRequest } from "@/types/api";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectField, TextArea, TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useAction } from "@/hooks/use-action";
import { newIdempotencyKey } from "@/lib/http";
import { humanize, toPaise } from "@/lib/format";
import { allRefundsApi } from "@/services/admin";

const REASONS: RefundRequest["reason"][] = [
  "CHANGED_MIND",
  "DAMAGED_OR_DEFECTIVE",
  "NOT_AS_DESCRIBED",
  "NOT_RECEIVED",
  "SERVICE_ISSUE",
  "DUPLICATE_PAYMENT",
  "OTHER",
];

// an admin refund is approved and sent to the provider at once
export function IssueRefundDialog({
  open,
  onClose,
  orderId,
  currency,
}: {
  open: boolean;
  onClose: () => void;
  orderId: string;
  currency: string;
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<RefundRequest["reason"]>("OTHER");
  const [note, setNote] = useState("");
  // one key per refund attempt; a retry after an error reuses it
  const key = useRef<string | null>(null);

  const issue = useAction(
    (body: RefundRequest) => {
      key.current ??= newIdempotencyKey();
      return allRefundsApi.issue(body, key.current);
    },
    {
      success: (refund) => `Refund ${humanize(refund.status).toLowerCase()}`,
      invalidate: [
        ["admin", "orders"],
        ["admin", "refunds"],
      ],
      onSuccess: () => {
        key.current = null;
        setAmount("");
        setNote("");
        onClose();
      },
    },
  );

  return (
    <Modal open={open} onClose={onClose} title="Issue a refund">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          issue.mutate({
            orderId,
            reason,
            ...(amount ? { amountPaise: toPaise(amount) } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          });
        }}
      >
        <TextField
          label={`Amount (${currency})`}
          type="number"
          min="1"
          step="0.01"
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
            key.current = null;
          }}
          hint="Leave empty to refund everything that is left on the order."
        />
        <SelectField
          label="Reason"
          value={reason}
          onChange={(event) => {
            setReason(event.target.value as RefundRequest["reason"]);
            key.current = null;
          }}
          options={REASONS.map((r) => ({ value: r, label: humanize(r) }))}
        />
        <TextArea
          label="Note (optional)"
          value={note}
          maxLength={500}
          onChange={(event) => {
            setNote(event.target.value);
            key.current = null;
          }}
        />
        <div className="flex justify-end gap-2">
          <Button tone="paper" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" tone="danger" busy={issue.isPending}>
            Send refund
          </Button>
        </div>
      </form>
    </Modal>
  );
}
