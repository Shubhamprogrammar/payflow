"use client";

import type { Seller } from "@/types/api";
import { useState } from "react";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { sellersApi } from "@/services/admin";

// approve / reject / suspend / reactivate, depending on where the seller stands
export function SellerActions({ seller }: { seller: Seller }) {
  const [dialog, setDialog] = useState<"reject" | "suspend" | null>(null);
  const invalidate = [["admin", "sellers"]] as const;
  const close = () => setDialog(null);
  const approve = useAction(sellersApi.approve, { success: "Seller approved", invalidate });
  const reactivate = useAction(sellersApi.reactivate, {
    success: "Seller reactivated",
    invalidate,
  });
  const reject = useAction(
    ({ id, reason }: { id: string; reason: string }) => sellersApi.reject(id, reason),
    { success: "Application rejected", invalidate, onSuccess: close },
  );
  const suspend = useAction(
    ({ id, reason }: { id: string; reason: string }) => sellersApi.suspend(id, reason),
    { success: "Seller suspended", invalidate, onSuccess: close },
  );

  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {seller.status === "PENDING" && (
        <>
          <Button
            size="sm"
            tone="mint"
            busy={approve.isPending}
            onClick={() => approve.mutate(seller.id)}
          >
            Approve
          </Button>
          <Button size="sm" tone="danger" onClick={() => setDialog("reject")}>
            Reject
          </Button>
        </>
      )}
      {seller.status === "APPROVED" && (
        <Button size="sm" tone="danger" onClick={() => setDialog("suspend")}>
          Suspend
        </Button>
      )}
      {seller.status === "SUSPENDED" && (
        <Button
          size="sm"
          tone="mint"
          busy={reactivate.isPending}
          onClick={() => reactivate.mutate(seller.id)}
        >
          Reactivate
        </Button>
      )}
      <ReasonDialog
        open={dialog === "reject"}
        title={`Reject ${seller.businessName}`}
        hint="Shown to the applicant. They may apply again."
        confirm="Reject"
        busy={reject.isPending}
        onClose={close}
        onSubmit={(reason) => reject.mutate({ id: seller.id, reason })}
      />
      <ReasonDialog
        open={dialog === "suspend"}
        title={`Suspend ${seller.businessName}`}
        hint="Hides all their stores and products, and locks them out of managing them."
        confirm="Suspend"
        busy={suspend.isPending}
        onClose={close}
        onSubmit={(reason) => suspend.mutate({ id: seller.id, reason })}
      />
    </div>
  );
}
