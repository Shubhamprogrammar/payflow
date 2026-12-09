"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LedgerTabs } from "@/components/admin/ledger-filter-bar";
import { NextBatch, SettlementHistory } from "@/components/admin/settlement-batch";
import { TransfersTab } from "@/components/admin/settlement-transfers";
import { Button } from "@/components/ui/button";
import { BareInput } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";

type Tab = "next" | "history" | "transfers";

export default function SettlementsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("next");

  return (
    <>
      <PageHeader
        kicker="Pay day"
        title="Settlements"
        actions={
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const id = String(new FormData(event.currentTarget).get("sellerId") ?? "").trim();
              if (id) router.push(`/admin/settlements/sellers/${id}`);
            }}
          >
            <BareInput
              name="sellerId"
              placeholder="Seller id…"
              aria-label="Open a seller's payouts"
              className="w-48 py-1.5 font-mono text-xs"
            />
            <Button type="submit" tone="paper" size="sm">
              Open seller
            </Button>
          </form>
        }
      >
        Sellers are paid what is available after the hold period, in batches. Each transfer is
        tracked until the rail confirms it.
      </PageHeader>
      <LedgerTabs
        tabs={[
          { value: "next", label: "Next batch" },
          { value: "history", label: "Past batches" },
          { value: "transfers", label: "All transfers" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "next" && <NextBatch />}
      {tab === "history" && <SettlementHistory />}
      {tab === "transfers" && <TransfersTab />}
    </>
  );
}
