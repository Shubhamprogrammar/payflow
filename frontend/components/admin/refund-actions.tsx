"use client";

import type { AdminRefund } from "@/types/api";
import { useState } from "react";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { humanize } from "@/lib/format";
import { allRefundsApi } from "@/services/admin";

// the next move for a refund, by its status
export function RefundActions({ refund }: { refund: AdminRefund }) {
  const [dialog, setDialog] = useState<"approve" | "reject" | null>(null);
  const invalidate = [["admin", "refunds"]] as const;
  const close = () => setDialog(null);
  const said = (r: AdminRefund) => `Refund ${humanize(r.status).toLowerCase()}`;
  const approve = useAction(
    ({ id, note }: { id: string; note: string }) => allRefundsApi.approve(id, note || undefined),
    { success: said, invalidate, onSuccess: close },
  );
  const reject = useAction(
    ({ id, note }: { id: string; note: string }) => allRefundsApi.reject(id, note),
    { success: said, invalidate, onSuccess: close },
  );
  const retry = useAction(allRefundsApi.retry, { success: said, invalidate });
  const sync = useAction(allRefundsApi.sync, { success: said, invalidate });

  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {refund.status === "REQUESTED" && (
        <>
          <Button size="sm" tone="mint" onClick={() => setDialog("approve")}>
            Approve
          </Button>
          <Button size="sm" tone="danger" onClick={() => setDialog("reject")}>
            Reject
          </Button>
        </>
      )}
      {refund.status === "FAILED" && (
        <Button
          size="sm"
          tone="marigold"
          busy={retry.isPending}
          onClick={() => retry.mutate(refund.id)}
        >
          Retry
        </Button>
      )}
      {refund.status === "PROCESSING" && (
        <Button
          size="sm"
          tone="cobalt"
          busy={sync.isPending}
          onClick={() => sync.mutate(refund.id)}
        >
          Ask provider
        </Button>
      )}
      <ReasonDialog
        open={dialog === "approve"}
        title="Approve refund"
        label="Note (optional)"
        hint="The money is sent to the provider straight away."
        required={false}
        tone="mint"
        confirm="Approve & send"
        busy={approve.isPending}
        onClose={close}
        onSubmit={(note) => approve.mutate({ id: refund.id, note })}
      />
      <ReasonDialog
        open={dialog === "reject"}
        title="Reject refund"
        label="Note for the customer"
        minLength={1}
        confirm="Reject"
        busy={reject.isPending}
        onClose={close}
        onSubmit={(note) => reject.mutate({ id: refund.id, note })}
      />
    </div>
  );
}
