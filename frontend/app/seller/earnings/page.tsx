"use client";

import type { JournalKind, SellerEarnings } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { Chips } from "@/components/ui/chips";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stat, StatGrid } from "@/components/ui/stat";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDateTime, formatMoney, humanize, shortId } from "@/lib/format";
import { earningsApi } from "@/services/seller";

const KINDS: readonly JournalKind[] = [
  "CAPTURE",
  "ORDER_REFUND",
  "ADJUSTMENT",
  "REVERSAL",
  "PAYOUT_INITIATED",
  "PAYOUT_PROCESSED",
  "PAYOUT_FAILED",
  "PAYOUT_REVERSED",
];

function CurrencyBook({ row }: { row: SellerEarnings }) {
  const money = (paise: number) => formatMoney(paise, row.currency);
  return (
    <section className="space-y-5">
      <StatGrid>
        <Stat
          tone="mint"
          label="Available"
          value={money(row.availablePaise)}
          note="Goes out in the next payout"
        />
        <Stat
          tone="marigold"
          label="Pending"
          value={money(row.pendingPaise)}
          note="Still in the hold window"
        />
        <Stat tone="cobalt" label="In transit" value={money(row.inTransitPaise)} />
        <Stat tone="rose" label="Paid out" value={money(row.paidOutPaise)} />
      </StatGrid>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={`How the till adds up · ${row.currency}`} />
          <div className="px-5 py-3">
            <DetailList
              items={[
                ["Gross sales", money(row.grossSalesPaise)],
                ["Refunded to customers", `−${money(row.refundedToCustomersPaise)}`],
                ["Platform commission", `−${money(row.commissionPaise)}`],
                ["GST held for the taxman", `−${money(row.taxHeldPaise)}`],
                ["Adjustments", money(row.adjustmentsPaise)],
                [
                  <strong key="b">Balance owed to you</strong>,
                  <strong key="v" className="font-display text-lg">
                    {money(row.balancePaise)}
                  </strong>,
                ],
              ]}
            />
            <p className="text-ink-faint mt-2 text-xs">
              Last posting {formatDateTime(row.lastPostedAt)}
            </p>
          </div>
        </Card>
        <Card>
          <CardHeader title="Where the balance sits" />
          <div className="px-5 py-3">
            <DetailList
              items={[
                ["Pending (inside hold)", money(row.pendingPaise)],
                ["Available to pay", money(row.availablePaise)],
                ["Held by the market", money(row.heldPaise)],
                ["On its way to you", money(row.inTransitPaise)],
                row.deficitPaise > 0 && [
                  <span key="d" className="text-tomato">
                    Deficit (refunds beyond balance)
                  </span>,
                  <span key="dv" className="text-tomato">
                    {money(row.deficitPaise)}
                  </span>,
                ],
                ["Paid out to date", money(row.paidOutPaise)],
              ]}
            />
            <Link
              href="/seller/settlements"
              className="text-cobalt mt-2 inline-block text-sm font-bold underline"
            >
              See payouts →
            </Link>
          </div>
        </Card>
      </div>
    </section>
  );
}

function Entries() {
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<JournalKind | "">("");
  const query = useQuery({
    queryKey: ["seller", "earnings", "entries", page, kind],
    queryFn: () => earningsApi.entries({ page, kind: kind || undefined }),
  });

  return (
    <Card className="mt-10">
      <CardHeader title="The ledger" />
      <div className="space-y-4 p-5">
        <p className="text-ink-soft text-sm">
          Every line that touched what the market owes you. A credit adds to your balance; a debit
          takes from it.
        </p>
        <Chips
          options={KINDS}
          value={kind}
          onChange={(value) => {
            setKind(value);
            setPage(1);
          }}
        />
        <QueryState query={query}>
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState title="Blank page">
                Entries appear after your first paid order.
              </EmptyState>
            ) : (
              <>
                <div className="border-ink ruled overflow-x-auto border-2 bg-[#fffdf6]">
                  <table className="w-full min-w-[640px] font-mono text-sm leading-9">
                    <thead>
                      <tr className="border-tomato border-b-2">
                        {["Posted", "Entry", "Order", "Debit", "Credit"].map((header, i) => (
                          <th
                            key={header}
                            scope="col"
                            className={`px-3 text-[11px] tracking-widest uppercase ${
                              i >= 3 ? "text-right" : "text-left"
                            }`}
                          >
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((entry) => (
                        <tr key={entry.id}>
                          <td className="border-tomato/50 border-r px-3 text-xs">
                            {formatDateTime(entry.postedAt)}
                          </td>
                          <td className="px-3">{humanize(entry.kind)}</td>
                          <td className="px-3 text-xs">
                            {entry.orderId ? (
                              <Link href={`/seller/orders/${entry.orderId}`} className="underline">
                                {shortId(entry.orderId)}
                              </Link>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="text-tomato px-3 text-right tabular-nums">
                            {entry.side === "DEBIT"
                              ? formatMoney(entry.amountPaise, entry.currency)
                              : ""}
                          </td>
                          <td className="text-mint px-3 text-right tabular-nums">
                            {entry.side === "CREDIT"
                              ? formatMoney(entry.amountPaise, entry.currency)
                              : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination meta={data.meta} onPage={setPage} />
              </>
            )
          }
        </QueryState>
      </div>
    </Card>
  );
}

function Earnings() {
  const summary = useQuery({ queryKey: ["seller", "earnings"], queryFn: earningsApi.summary });
  return (
    <>
      <PageHeader kicker="Earnings" title="Counting the till">
        Worked out from the double-entry ledger, never from a guess in the browser.
      </PageHeader>
      <QueryState query={summary}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState title="No takings yet">Your first paid order starts the book.</EmptyState>
          ) : (
            <div className="space-y-10">
              {rows.map((row) => (
                <CurrencyBook key={row.currency} row={row} />
              ))}
            </div>
          )
        }
      </QueryState>
      <Entries />
    </>
  );
}

export default function SellerEarningsPage() {
  return (
    <SellerGate>
      <Earnings />
    </SellerGate>
  );
}
