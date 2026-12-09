"use client";

import type { SellerStatus } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerActions } from "@/components/admin/seller-actions";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDate, humanize } from "@/lib/format";
import { sellersApi } from "@/services/admin";

const STATUSES: SellerStatus[] = ["PENDING", "APPROVED", "REJECTED", "SUSPENDED"];

export default function AdminSellersPage() {
  // the queue opens on what needs a decision
  const [status, setStatus] = useState<SellerStatus | "">("PENDING");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["admin", "sellers", status, page],
    queryFn: () => sellersApi.list({ page, status: status || undefined }),
  });

  return (
    <>
      <PageHeader kicker="People" title="Stall applications">
        Oldest first. Approving makes the applicant a seller in the same step.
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
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(s) => s.id}
              empty={
                <EmptyState title="The queue is empty">No sellers with this status.</EmptyState>
              }
              columns={[
                {
                  header: "Business",
                  cell: (s) => (
                    <Link href={`/admin/sellers/${s.id}`} className="hover:text-cobalt">
                      <p className="font-bold underline-offset-4 hover:underline">
                        {s.businessName}
                      </p>
                      <p className="text-ink-soft text-xs">
                        {humanize(s.businessType)} · {s.country} · {s.phone}
                      </p>
                    </Link>
                  ),
                },
                { header: "Status", cell: (s) => <Stamp status={s.status} /> },
                { header: "Applied", cell: (s) => formatDate(s.createdAt) },
                { header: "Reviewed", cell: (s) => formatDate(s.reviewedAt) },
                { header: "Actions", align: "right", cell: (s) => <SellerActions seller={s} /> },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}
