"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FilterBar, type FilterValues } from "@/components/admin/ledger-filter-bar";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/cn";
import { formatDateTime, humanize, shortId } from "@/lib/format";
import { systemApi } from "@/services/admin";

export default function AuditLogsPage() {
  const { user } = useAuth();
  const isSuper = user?.role === "SUPER_ADMIN";
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<FilterValues>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["admin", "audit", page, filters],
    queryFn: () => systemApi.auditLogs({ page, limit: 25, ...filters }),
    enabled: isSuper,
  });

  if (!isSuper) {
    return (
      <EmptyState title="Super admins only">
        The audit trail is kept under a separate lock. Ask a super admin.
      </EmptyState>
    );
  }

  return (
    <>
      <PageHeader kicker="Who did what" title="Audit log">
        Every sensitive action, newest first. Click a line to see its details.
      </PageHeader>
      <FilterBar
        fields={[
          { name: "action", label: "Action", placeholder: "e.g. seller.approved" },
          { name: "actorId", label: "Actor id" },
          { name: "targetId", label: "Target id" },
        ]}
        onApply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      <QueryState query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="Nothing recorded" />
          ) : (
            <>
              <ol className="border-ink bg-card shadow-print ruled rounded-[3px] border-2">
                {data.items.map((entry) => {
                  const open = openId === entry.id;
                  return (
                    <li
                      key={entry.id}
                      className="border-ink/20 border-b border-dashed last:border-0"
                    >
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenId(open ? null : entry.id)}
                        className={cn(
                          "grid w-full grid-cols-[140px_1fr_auto] items-center gap-4 px-4 py-2 text-left text-sm sm:grid-cols-[170px_220px_1fr_auto]",
                          open ? "bg-rose-soft" : "hover:bg-marigold-soft",
                        )}
                      >
                        <span className="font-mono text-[11px]">
                          {formatDateTime(entry.createdAt)}
                        </span>
                        <span className="font-mono text-xs font-bold">{entry.action}</span>
                        <span className="text-ink-soft hidden truncate text-xs sm:block">
                          {humanize(entry.targetType)} {shortId(entry.targetId)} · by{" "}
                          {entry.actorId ? shortId(entry.actorId) : "system"}
                        </span>
                        <span aria-hidden className="font-mono">
                          {open ? "−" : "+"}
                        </span>
                      </button>
                      {open && (
                        <div className="bg-paper-deep border-ink/20 space-y-2 border-t border-dashed px-4 py-3 text-xs">
                          <div className="grid gap-1 font-mono sm:grid-cols-2">
                            <p>Actor: {entry.actorId ?? "system"}</p>
                            <p>
                              Target: {entry.targetType} {entry.targetId ?? "—"}
                            </p>
                            <p>IP: {entry.ip ?? "—"}</p>
                            <p>Request: {entry.requestId ?? "—"}</p>
                          </div>
                          <pre className="bg-ink text-paper max-h-80 overflow-auto rounded-[3px] p-3 font-mono text-[11px] leading-relaxed">
                            {JSON.stringify(entry.metadata, null, 2)}
                          </pre>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>
    </>
  );
}
