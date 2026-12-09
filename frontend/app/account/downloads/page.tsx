"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { DownloadButton } from "@/components/account/download-button";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, QueryState } from "@/components/ui/states";
import { formatDate } from "@/lib/format";
import { myOrdersApi } from "@/services/shop";

// orders that still give access to their files
const HAS_ACCESS = new Set(["PAID", "PARTIALLY_REFUNDED"]);

export default function DownloadsPage() {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["orders", "mine", "downloads", page],
    queryFn: () => myOrdersApi.list({ page, limit: 50 }),
  });

  return (
    <>
      <PageHeader kicker="My Pocket" title="Downloads">
        Files you bought. Each click makes a short-lived link and may count against the
        seller&apos;s download limit.
      </PageHeader>
      <QueryState query={query}>
        {(data) => {
          const files = data.items
            .filter((order) => HAS_ACCESS.has(order.status))
            .flatMap((order) =>
              order.items
                .filter((item) => item.type === "DIGITAL")
                .map((item) => ({ order, item })),
            );
          return (
            <>
              {files.length === 0 ? (
                <EmptyState
                  title="No downloads on this page"
                  action={
                    <ButtonLink href="/shop?type=DIGITAL" tone="cobalt">
                      Find downloads
                    </ButtonLink>
                  }
                >
                  E-books, templates, music and courses you buy appear here.
                </EmptyState>
              ) : (
                <ul className="grid gap-5 md:grid-cols-2">
                  {files.map(({ order, item }, index) => (
                    <li
                      key={item.id}
                      className={`bg-cobalt-soft border-ink shadow-print relative rounded-[3px] border-2 p-5 ${
                        index % 2 ? "rotate-[0.4deg]" : "-rotate-[0.4deg]"
                      }`}
                    >
                      <span
                        aria-hidden
                        className="bg-cobalt text-card border-ink absolute -top-3 right-4 rounded-full border-2 px-2 font-mono text-[10px] font-bold"
                      >
                        ◆ FILE
                      </span>
                      <p className="font-display text-xl font-bold">{item.title}</p>
                      <p className="text-ink-soft mt-1 font-mono text-[11px]">
                        <Link href={`/account/orders/${order.id}`} className="underline">
                          {order.orderNumber}
                        </Link>{" "}
                        · {order.storeName} · {formatDate(order.paidAt)}
                      </p>
                      <div className="mt-4">
                        <DownloadButton orderId={order.id} itemId={item.id} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          );
        }}
      </QueryState>
    </>
  );
}
