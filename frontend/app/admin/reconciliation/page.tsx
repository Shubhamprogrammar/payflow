"use client";

import { useState } from "react";
import { LedgerTabs } from "@/components/admin/ledger-filter-bar";
import { ReconItems } from "@/components/admin/recon-items";
import { RunBanner, RunsList, StartRun } from "@/components/admin/recon-runs";
import { PageHeader } from "@/components/ui/page-header";

export default function ReconciliationPage() {
  const [tab, setTab] = useState<"items" | "runs">("items");
  const [runId, setRunId] = useState<string | undefined>(undefined);

  return (
    <>
      <PageHeader kicker="Two sets of books" title="Reconciliation">
        Our records against what Razorpay, Stripe and the payout rails say happened.
      </PageHeader>
      <div className="mb-8">
        <StartRun />
      </div>
      <LedgerTabs
        tabs={[
          { value: "items", label: "Mismatches" },
          { value: "runs", label: "Runs" },
        ]}
        value={tab}
        onChange={(value) => {
          setTab(value);
          if (value === "runs") setRunId(undefined);
        }}
      />
      {tab === "items" ? (
        <>
          {runId && <RunBanner runId={runId} onClear={() => setRunId(undefined)} />}
          <ReconItems runId={runId} />
        </>
      ) : (
        <RunsList
          onOpenRun={(id) => {
            setRunId(id);
            setTab("items");
          }}
        />
      )}
    </>
  );
}
