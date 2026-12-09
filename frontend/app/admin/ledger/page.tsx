"use client";

import { useState } from "react";
import { AdjustTab } from "@/components/admin/ledger-adjust";
import { AccountsTab, EntriesTab, JournalsTab } from "@/components/admin/ledger-books";
import { LedgerTabs } from "@/components/admin/ledger-filter-bar";
import { CommissionsTab, IntegrityTab, TrialBalanceTab } from "@/components/admin/ledger-reports";
import { PageHeader } from "@/components/ui/page-header";
import { useAuth } from "@/hooks/use-auth";

type Tab = "journals" | "accounts" | "entries" | "trial" | "commissions" | "integrity" | "adjust";

export default function LedgerPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("journals");
  const tabs: { value: Tab; label: string }[] = [
    { value: "journals", label: "Journals" },
    { value: "accounts", label: "Accounts" },
    { value: "entries", label: "Entries" },
    { value: "trial", label: "Trial balance" },
    { value: "commissions", label: "Commission" },
    { value: "integrity", label: "Integrity" },
    ...(user?.role === "SUPER_ADMIN" ? [{ value: "adjust" as const, label: "Adjust" }] : []),
  ];

  return (
    <>
      <PageHeader kicker="The big book" title="Ledger">
        Every rupee written twice. Journals are append-only; corrections are new journals.
      </PageHeader>
      <LedgerTabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "journals" && <JournalsTab />}
      {tab === "accounts" && <AccountsTab />}
      {tab === "entries" && <EntriesTab />}
      {tab === "trial" && <TrialBalanceTab />}
      {tab === "commissions" && <CommissionsTab />}
      {tab === "integrity" && <IntegrityTab />}
      {tab === "adjust" && <AdjustTab />}
    </>
  );
}
