"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { ReverseJournalButton } from "@/components/admin/ledger-adjust";
import { JournalSheet } from "@/components/admin/ledger-journal";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { QueryState } from "@/components/ui/states";
import { useAuth } from "@/hooks/use-auth";
import { shortId } from "@/lib/format";
import { ledgerApi } from "@/services/admin";

export default function JournalPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ["admin", "ledger", "journal", id],
    queryFn: () => ledgerApi.journal(id),
  });

  return (
    <>
      <PageHeader
        kicker="Journal"
        title={`Entry ${shortId(id)}`}
        actions={
          <ButtonLink href="/admin/ledger" tone="paper" size="sm">
            ← Ledger
          </ButtonLink>
        }
      />
      <QueryState query={query}>
        {(journal) => (
          <JournalSheet
            journal={journal}
            link={false}
            actions={
              user?.role === "SUPER_ADMIN" &&
              journal.kind !== "REVERSAL" &&
              !journal.reversedBy && <ReverseJournalButton journal={journal} />
            }
          />
        )}
      </QueryState>
    </>
  );
}
