"use client";

import type { Page } from "@/lib/api-client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/cn";
import { allRefundsApi, reconciliationApi, sellersApi, webhooksApi } from "@/services/admin";

interface Pile {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly load: () => Promise<Page<unknown>>;
}

const PILES: readonly Pile[] = [
  {
    key: "sellers",
    label: "Seller applications",
    href: "/admin/sellers",
    load: () => sellersApi.list({ status: "PENDING", limit: 1 }),
  },
  {
    key: "refunds-requested",
    label: "Refunds waiting",
    href: "/admin/refunds",
    load: () => allRefundsApi.list({ status: "REQUESTED", limit: 1 }),
  },
  {
    key: "refunds-failed",
    label: "Refunds failed",
    href: "/admin/refunds",
    load: () => allRefundsApi.list({ status: "FAILED", limit: 1 }),
  },
  {
    key: "webhooks-dead",
    label: "Dead webhooks",
    href: "/admin/webhooks",
    load: () => webhooksApi.list({ status: "DEAD", limit: 1 }),
  },
  {
    key: "recon-open",
    label: "Open mismatches",
    href: "/admin/reconciliation",
    load: () => reconciliationApi.items({ status: "OPEN", limit: 1 }),
  },
];

function PileCard({ pile, index }: { pile: Pile; index: number }) {
  const query = useQuery({
    queryKey: ["admin", "attention", pile.key],
    queryFn: pile.load,
  });
  const count = query.data?.meta.total;
  return (
    <Link
      href={pile.href}
      className={cn(
        "border-ink shadow-print-sm hover:shadow-print block rounded-[3px] border-2 px-4 py-3 transition-transform hover:-translate-y-0.5",
        count ? "bg-rose-soft" : "bg-card",
        index % 2 ? "rotate-1" : "-rotate-1",
      )}
    >
      <p className="font-mono text-[10px] font-bold tracking-widest uppercase">{pile.label}</p>
      <p className="font-display text-4xl font-black tabular-nums">
        {query.isPending ? "…" : query.error ? "?" : count}
      </p>
      <p className="text-xs font-semibold">{count ? "Needs a human →" : "Clear"}</p>
    </Link>
  );
}

// the in-tray: piles of work only a person can clear
export function AttentionTray() {
  return (
    <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {PILES.map((pile, index) => (
        <PileCard key={pile.key} pile={pile} index={index} />
      ))}
    </div>
  );
}
