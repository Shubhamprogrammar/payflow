"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { useState } from "react";
import { TransfersTab } from "@/components/admin/settlement-transfers";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { TextArea, TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatMoney, shortId } from "@/lib/format";
import { settlementsApi } from "@/services/admin";

export default function SellerPayoutsPage() {
  const { sellerId } = useParams<{ sellerId: string }>();
  const query = useQuery({
    queryKey: ["admin", "settlements", "seller", sellerId],
    queryFn: () => settlementsApi.seller(sellerId),
  });
  const invalidate = [["admin", "settlements"]] as const;
  const [holdOpen, setHoldOpen] = useState(false);
  const setAccount = useAction(
    (routeAccountId: string | null) => settlementsApi.setPayoutAccount(sellerId, routeAccountId),
    { success: "Payout account saved", invalidate },
  );
  const hold = useAction((reason: string) => settlementsApi.hold(sellerId, reason), {
    success: "Payouts on hold",
    invalidate,
    onSuccess: () => setHoldOpen(false),
  });
  const release = useAction(() => settlementsApi.release(sellerId), {
    success: "Hold released",
    invalidate,
  });

  return (
    <>
      <PageHeader
        kicker="Seller payouts"
        title={`Seller ${shortId(sellerId)}`}
        actions={
          <ButtonLink href="/admin/settlements" tone="paper" size="sm">
            ← Settlements
          </ButtonLink>
        }
      >
        <span className="font-mono text-xs">{sellerId}</span>
      </PageHeader>
      <QueryState query={query}>
        {(payouts) => (
          <div className="space-y-8">
            {payouts.earnings.length === 0 && (
              <p className="text-ink-soft text-sm">No earnings in the ledger yet.</p>
            )}
            {payouts.earnings.map((e) => (
              <section key={e.currency}>
                <h2 className="font-display mb-3 text-xl font-bold">{e.currency} balance</h2>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Card tone="mint" className="p-4">
                    <p className="font-mono text-[11px] font-bold tracking-widest uppercase">
                      Available
                    </p>
                    <p className="font-display text-3xl font-black">
                      {formatMoney(e.availablePaise, e.currency)}
                    </p>
                  </Card>
                  <Card className="p-4">
                    <DetailList
                      items={[
                        ["Balance", formatMoney(e.balancePaise, e.currency)],
                        ["Pending (hold)", formatMoney(e.pendingPaise, e.currency)],
                      ]}
                    />
                  </Card>
                  <Card className="p-4">
                    <DetailList
                      items={[
                        ["In transit", formatMoney(e.inTransitPaise, e.currency)],
                        ["Held", formatMoney(e.heldPaise, e.currency)],
                      ]}
                    />
                  </Card>
                  <Card className="p-4">
                    <DetailList
                      items={[
                        ["Paid out", formatMoney(e.paidOutPaise, e.currency)],
                        ["Deficit", formatMoney(e.deficitPaise, e.currency)],
                      ]}
                    />
                  </Card>
                </div>
              </section>
            ))}

            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader title="Payout account" />
                <form
                  className="space-y-4 p-5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const value = String(
                      new FormData(event.currentTarget).get("routeAccountId") ?? "",
                    ).trim();
                    setAccount.mutate(value || null);
                  }}
                >
                  <TextField
                    label="Razorpay Route account"
                    name="routeAccountId"
                    placeholder="acc_..."
                    defaultValue={payouts.routeAccountId ?? ""}
                    hint="Empty means the simulator rail pays this seller."
                  />
                  <div className="flex gap-2">
                    <Button type="submit" tone="ink" size="sm" busy={setAccount.isPending}>
                      Save
                    </Button>
                    {payouts.routeAccountId && (
                      <Button
                        tone="paper"
                        size="sm"
                        onClick={() => setAccount.mutate(null)}
                        busy={setAccount.isPending}
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                </form>
              </Card>

              <Card tone={payouts.payoutHold ? "rose" : "card"}>
                <CardHeader title="Payout hold">
                  {payouts.payoutHold ? (
                    <Stamp status="HELD" label="On hold" />
                  ) : (
                    <Stamp status="ACTIVE" label="Paying" />
                  )}
                </CardHeader>
                <div className="space-y-4 p-5">
                  {payouts.payoutHold ? (
                    <>
                      <DetailList
                        items={[
                          ["Reason", payouts.payoutHold.reason],
                          ["By", shortId(payouts.payoutHold.by)],
                          ["Since", formatDateTime(payouts.payoutHold.at)],
                        ]}
                      />
                      <Button
                        tone="mint"
                        size="sm"
                        busy={release.isPending}
                        onClick={() => release.mutate(undefined)}
                      >
                        Release hold
                      </Button>
                    </>
                  ) : (
                    <>
                      <p className="text-ink-soft text-sm">
                        A hold keeps this seller out of every batch until released.
                      </p>
                      <Button tone="danger" size="sm" onClick={() => setHoldOpen(true)}>
                        Put on hold
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            </div>

            <section>
              <h2 className="font-display mb-3 text-xl font-bold">Transfers</h2>
              <TransfersTab sellerId={sellerId} />
            </section>

            <Modal
              open={holdOpen}
              onClose={() => setHoldOpen(false)}
              title="Hold this seller's payouts"
            >
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  hold.mutate(String(new FormData(event.currentTarget).get("reason") ?? ""));
                }}
              >
                <TextArea label="Reason" name="reason" required minLength={5} maxLength={500} />
                <Button type="submit" tone="danger" busy={hold.isPending}>
                  Hold payouts
                </Button>
              </form>
            </Modal>
          </div>
        )}
      </QueryState>
    </>
  );
}
