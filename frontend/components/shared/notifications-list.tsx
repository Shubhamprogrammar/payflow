"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { notificationsApi } from "@/services/notifications";

// the same mailbox in every room
export function NotificationsPage() {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<"UNREAD" | "">("");
  const query = useQuery({
    queryKey: ["notifications", "list", page, filter],
    queryFn: () => notificationsApi.list({ page, unread: filter === "UNREAD" || undefined }),
  });
  const invalidate = [["notifications"]] as const;
  const markRead = useAction(notificationsApi.markRead, { invalidate });
  const markAll = useAction(() => notificationsApi.markAllRead(), {
    success: (result) => `Marked ${result.marked} as read`,
    invalidate,
  });

  return (
    <>
      <PageHeader
        kicker="Mailbox"
        title="Notes for you"
        actions={
          <Button
            tone="paper"
            size="sm"
            busy={markAll.isPending}
            onClick={() => markAll.mutate(undefined)}
          >
            Mark all read
          </Button>
        }
      />
      <div className="mb-5">
        <Chips
          options={["UNREAD"] as const}
          value={filter}
          onChange={(value) => {
            setFilter(value);
            setPage(1);
          }}
        />
      </div>
      <QueryState query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="Nothing in the mailbox">
              Order updates, refunds and payouts will show up here.
            </EmptyState>
          ) : (
            <>
              <ul className="space-y-3">
                {data.items.map((note, index) => (
                  <li
                    key={note.id}
                    className={cn(
                      "border-ink shadow-print-sm flex gap-4 rounded-[3px] border-2 p-4",
                      note.readAt ? "bg-card" : "bg-marigold-soft",
                      index % 2 ? "rotate-[0.3deg]" : "-rotate-[0.3deg]",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "border-ink mt-1 size-3 shrink-0 rounded-full border-2",
                        note.readAt ? "bg-paper" : "bg-rose",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="font-bold">{note.title}</p>
                        <p className="text-ink-faint font-mono text-[11px]">
                          {timeAgo(note.createdAt)}
                        </p>
                      </div>
                      <p className="text-ink-soft mt-1 text-sm">{note.body}</p>
                      <div className="mt-2 flex gap-3 text-xs font-bold">
                        {note.link && (
                          <Link
                            href={note.link}
                            onClick={() => !note.readAt && markRead.mutate(note.id)}
                            className="text-cobalt underline underline-offset-4"
                          >
                            Open →
                          </Link>
                        )}
                        {!note.readAt && (
                          <button
                            type="button"
                            onClick={() => markRead.mutate(note.id)}
                            className="underline underline-offset-4"
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>
    </>
  );
}
