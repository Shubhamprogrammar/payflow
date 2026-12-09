"use client";

import type { RefundStatus, SellerRefund } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chips } from "@/components/ui/chips";
import { TextArea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatMoney, humanize, shortId } from "@/lib/format";
import { sellingRefundsApi } from "@/services/seller";

const STATUSES: readonly RefundStatus[] = [
  "REQUESTED",
  "PROCESSING",
  "SUCCEEDED",
  "REJECTED",
  "FAILED",
  "CANCELLED",
];

const invalidate = [
  ["seller", "refunds"],
  ["seller", "orders"],
] as const;

type Decision = { refund: SellerRefund; verdict: "approve" | "reject" };

function DecisionForm({ decision, onDone }: { decision: Decision; onDone: () => void }) {
  const [note, setNote] = useState("");
  const { refund, verdict } = decision;
  const approve = useAction(() => sellingRefundsApi.approve(refund.id, note.trim() || undefined), {
    success: (result) => `Refund ${humanize(result.status).toLowerCase()}`,
    invalidate,
    onSuccess: onDone,
  });
  const reject = useAction(() => sellingRefundsApi.reject(refund.id, note.trim()), {
    success: "Refund declined",
    invalidate,
    onSuccess: onDone,
  });
  const action = verdict === "approve" ? approve : reject;

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        action.mutate(undefined);
      }}
    >
      <p className="text-sm">
        {verdict === "approve"
          ? `Send ${formatMoney(refund.amountPaise, refund.currency)} back to the customer now. The money leaves through the payment provider straight away.`
          : "The customer keeps their order and the reserved amount is freed."}
      </p>
      <TextArea
        label={verdict === "approve" ? "Note (optional)" : "Why not? (the customer sees this)"}
        value={note}
        required={verdict === "reject"}
        minLength={verdict === "reject" ? 1 : undefined}
        maxLength={500}
        onChange={(event) => setNote(event.target.value)}
      />
      <Button
        type="submit"
        tone={verdict === "approve" ? "mint" : "danger"}
        busy={action.isPending}
      >
        {verdict === "approve" ? "Approve & send" : "Decline"}
      </Button>
    </form>
  );
}

function RefundCard({
  refund,
  onDecide,
}: {
  refund: SellerRefund;
  onDecide: (d: Decision) => void;
}) {
  const money = (paise: number | null) => formatMoney(paise, refund.currency);
  return (
    <Card tone={refund.status === "REQUESTED" ? "rose" : "card"} className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-display text-3xl font-black">{money(refund.amountPaise)}</p>
          <p className="mt-1 text-sm font-semibold">{humanize(refund.reason)}</p>
          {refund.note && <p className="text-ink-soft mt-1 max-w-xl text-sm">“{refund.note}”</p>}
        </div>
        <Stamp status={refund.status} className="text-xs" />
      </div>
      <p className="mt-3 font-mono text-[11px]">
        asked {formatDateTime(refund.createdAt)} · customer {shortId(refund.customerId)} ·{" "}
        {refund.orderId ? (
          <Link href={`/seller/orders/${refund.orderId}`} className="underline">
            order {shortId(refund.orderId)}
          </Link>
        ) : (
          "no order"
        )}
      </p>
      {refund.decisionNote && (
        <p className="mt-2 text-sm">
          <span className="font-bold">Decision note:</span> {refund.decisionNote}
        </p>
      )}
      {refund.status === "SUCCEEDED" && refund.sellerAdjustmentPaise !== null && (
        <div className="border-ink/30 mt-4 grid gap-3 border-t border-dashed pt-3 text-sm sm:grid-cols-3">
          <div>
            <p className="font-mono text-[10px] tracking-wider uppercase">From your balance</p>
            <p className="font-bold">{money(refund.sellerAdjustmentPaise)}</p>
          </div>
          <div>
            <p className="font-mono text-[10px] tracking-wider uppercase">Commission returned</p>
            <p className="font-bold">{money(refund.commissionReversalPaise)}</p>
          </div>
          <div>
            <p className="font-mono text-[10px] tracking-wider uppercase">GST returned</p>
            <p className="font-bold">{money(refund.taxReversalPaise)}</p>
          </div>
        </div>
      )}
      {refund.status === "REQUESTED" && (
        <div className="mt-4 flex gap-2">
          <Button tone="mint" onClick={() => onDecide({ refund, verdict: "approve" })}>
            Approve
          </Button>
          <Button tone="paper" onClick={() => onDecide({ refund, verdict: "reject" })}>
            Decline
          </Button>
        </div>
      )}
    </Card>
  );
}

function Refunds() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<RefundStatus | "">("REQUESTED");
  const [decision, setDecision] = useState<Decision | null>(null);
  const query = useQuery({
    queryKey: ["seller", "refunds", "list", page, status],
    queryFn: () => sellingRefundsApi.list({ page, status: status || undefined }),
  });

  return (
    <>
      <PageHeader kicker="Refunds" title="Returns desk">
        Customers ask, you decide. Approved refunds come out of what you are owed; the commission
        and GST on that amount come back to you too.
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
            <EmptyState title="Desk is clear">No refund requests here.</EmptyState>
          ) : (
            <>
              <div className="space-y-5">
                {data.items.map((refund) => (
                  <RefundCard key={refund.id} refund={refund} onDecide={setDecision} />
                ))}
              </div>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>
      <Modal
        open={decision !== null}
        onClose={() => setDecision(null)}
        title={decision?.verdict === "approve" ? "Approve refund" : "Decline refund"}
      >
        {decision && (
          <DecisionForm
            key={decision.refund.id + decision.verdict}
            decision={decision}
            onDone={() => setDecision(null)}
          />
        )}
      </Modal>
    </>
  );
}

export default function SellerRefundsPage() {
  return (
    <SellerGate>
      <Refunds />
    </SellerGate>
  );
}
