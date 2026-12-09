"use client";

import type { PaymentProviderName, WebhookEvent } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Mono, Toolbar, ToolbarLabel } from "@/components/admin/toolbar";
import { Button } from "@/components/ui/button";
import { DetailList } from "@/components/ui/card";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { BareInput } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, humanize } from "@/lib/format";
import { webhooksApi } from "@/services/admin";

const STATUSES: WebhookEvent["status"][] = ["RECEIVED", "PROCESSED", "IGNORED", "DEAD"];
const PROVIDERS: PaymentProviderName[] = ["RAZORPAY", "STRIPE"];

export default function AdminWebhooksPage() {
  const [status, setStatus] = useState<WebhookEvent["status"] | "">("");
  const [provider, setProvider] = useState<PaymentProviderName | "">("");
  const [typed, setTyped] = useState("");
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["admin", "webhooks", status, provider, type, page],
    queryFn: () =>
      webhooksApi.list({
        page,
        status: status || undefined,
        provider: provider || undefined,
        type: type || undefined,
      }),
  });
  const detail = useQuery({
    queryKey: ["admin", "webhooks", "one", openId],
    queryFn: () => webhooksApi.get(openId!),
    enabled: Boolean(openId),
  });
  const replay = useAction(webhooksApi.replay, {
    success: "Queued for another go",
    invalidate: [["admin", "webhooks"]],
  });

  return (
    <>
      <PageHeader kicker="Money in" title="The post room">
        Signed messages from Razorpay and Stripe. Duplicates are counted, not processed twice. Dead
        events failed every retry; replay them once the cause is fixed.
      </PageHeader>
      <div className="mb-4 flex flex-wrap gap-4">
        <Chips
          options={STATUSES}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
        <Chips
          options={PROVIDERS}
          value={provider}
          onChange={(value) => {
            setProvider(value);
            setPage(1);
          }}
          allLabel="Both providers"
        />
      </div>
      <Toolbar>
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setType(typed.trim());
            setPage(1);
          }}
        >
          <ToolbarLabel label="Event type">
            <BareInput
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder="payment.captured"
              className="w-60 font-mono text-xs"
            />
          </ToolbarLabel>
          <Button type="submit" size="sm">
            Filter
          </Button>
        </form>
      </Toolbar>

      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(e) => e.id}
              empty={<EmptyState title="No events match" />}
              columns={[
                {
                  header: "Event",
                  cell: (e) => (
                    <button
                      type="button"
                      onClick={() => setOpenId(e.id)}
                      className="text-left hover:underline"
                    >
                      <p className="font-mono text-xs font-bold">{e.type}</p>
                      <p className="text-ink-soft text-xs">
                        {e.provider} · {humanize(e.object)}
                      </p>
                    </button>
                  ),
                },
                {
                  header: "Status",
                  cell: (e) => (
                    <div>
                      <Stamp status={e.status} />
                      {e.lastError && (
                        <p className="text-tomato mt-1 max-w-52 truncate text-xs">{e.lastError}</p>
                      )}
                    </div>
                  ),
                },
                {
                  header: "Tries",
                  align: "right",
                  cell: (e) => (
                    <span className="font-mono text-xs">
                      {e.attempts} / dup {e.duplicates} / re {e.replays}
                    </span>
                  ),
                },
                { header: "Received", cell: (e) => formatDateTime(e.receivedAt) },
                {
                  header: "",
                  align: "right",
                  cell: (e) =>
                    e.status === "RECEIVED" ? (
                      <span className="text-ink-faint text-xs">waiting</span>
                    ) : (
                      <Button
                        size="sm"
                        tone="paper"
                        busy={replay.isPending && replay.variables === e.id}
                        onClick={() => replay.mutate(e.id)}
                      >
                        Replay
                      </Button>
                    ),
                },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>

      <Modal open={Boolean(openId)} onClose={() => setOpenId(null)} title="Webhook event">
        <QueryState query={detail}>
          {(e) => (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-sm font-bold">{e.type}</p>
                <Stamp status={e.status} />
              </div>
              <DetailList
                items={[
                  ["Provider", e.provider],
                  ["Event id", <Mono key="e">{e.eventId}</Mono>],
                  ["Object", humanize(e.object)],
                  ["Provider order", <Mono key="o">{e.providerOrderId ?? "—"}</Mono>],
                  ["Provider payment", <Mono key="p">{e.providerPaymentId ?? "—"}</Mono>],
                  ["Provider refund", <Mono key="r">{e.providerRefundId ?? "—"}</Mono>],
                  ["Attempts", e.attempts],
                  ["Duplicates", e.duplicates],
                  ["Replays", e.replays],
                  ["Occurred", formatDateTime(e.occurredAt)],
                  ["Received", formatDateTime(e.receivedAt)],
                  ["Processed", formatDateTime(e.processedAt)],
                  Boolean(e.result) && ["Result", e.result],
                  Boolean(e.lastError) && ["Last error", e.lastError],
                ]}
              />
              <p className="text-ink-faint text-xs">The provider&apos;s payload is not stored.</p>
            </div>
          )}
        </QueryState>
      </Modal>
    </>
  );
}
