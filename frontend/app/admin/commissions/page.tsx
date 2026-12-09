"use client";

import type { CommissionRule, CommissionScope } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Mono } from "@/components/admin/toolbar";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { CATEGORIES } from "@/lib/constants";
import { formatBps, formatDate, humanize } from "@/lib/format";
import { commissionsApi } from "@/services/admin";

const SCOPES: CommissionScope[] = ["GLOBAL", "CATEGORY", "SELLER"];

// "12.5" (percent) → 1250 bps
const toBps = (percent: string) => Math.round(Number(percent) * 100);

function NewRuleForm() {
  const [scope, setScope] = useState<CommissionScope>("CATEGORY");
  const [rate, setRate] = useState("");
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [sellerId, setSellerId] = useState("");
  const [note, setNote] = useState("");
  const create = useAction(commissionsApi.create, {
    success: "Rule added",
    invalidate: [["admin", "commissions"]],
    onSuccess: () => {
      setRate("");
      setNote("");
      setSellerId("");
    },
  });

  return (
    <Card tone="marigold">
      <CardHeader title="Write a new rule" />
      <form
        className="grid gap-4 p-5 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate({
            scope,
            rateBps: toBps(rate),
            ...(scope === "CATEGORY" ? { category } : {}),
            ...(scope === "SELLER" ? { sellerId: sellerId.trim() } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          });
        }}
      >
        <SelectField
          label="Applies to"
          value={scope}
          onChange={(event) => setScope(event.target.value as CommissionScope)}
          options={SCOPES.map((s) => ({ value: s, label: humanize(s) }))}
        />
        <TextField
          label="Rate (%)"
          type="number"
          min="0"
          max="50"
          step="0.01"
          value={rate}
          onChange={(event) => setRate(event.target.value)}
          required
          hint="0–50%, charged on the taxable value."
        />
        {scope === "CATEGORY" && (
          <SelectField
            label="Category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            options={CATEGORIES.map((c) => ({ value: c, label: humanize(c) }))}
          />
        )}
        {scope === "SELLER" && (
          <TextField
            label="Seller id"
            value={sellerId}
            onChange={(event) => setSellerId(event.target.value)}
            required
            className="font-mono"
          />
        )}
        <TextField
          label="Note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className={scope === "GLOBAL" ? "" : "sm:col-span-2"}
        />
        <div className="flex items-end sm:col-span-2">
          <Button type="submit" tone="ink" busy={create.isPending}>
            Add rule
          </Button>
        </div>
      </form>
    </Card>
  );
}

export default function AdminCommissionsPage() {
  const [scope, setScope] = useState<CommissionScope | "">("");
  const [active, setActive] = useState<"ACTIVE" | "INACTIVE" | "">("ACTIVE");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<CommissionRule | null>(null);
  const [rate, setRate] = useState("");
  const [note, setNote] = useState("");

  const query = useQuery({
    queryKey: ["admin", "commissions", scope, active, page],
    queryFn: () =>
      commissionsApi.list({
        page,
        scope: scope || undefined,
        active: active ? active === "ACTIVE" : undefined,
      }),
  });
  const invalidate = [["admin", "commissions"]] as const;
  const update = useAction(
    ({ id, body }: { id: string; body: Parameters<typeof commissionsApi.update>[1] }) =>
      commissionsApi.update(id, body),
    { success: "Rule updated", invalidate, onSuccess: () => setEditing(null) },
  );

  return (
    <>
      <PageHeader kicker="Market" title="Commission rules">
        The most specific active rule wins: <strong>seller</strong> beats <strong>category</strong>{" "}
        beats <strong>global</strong>, and with none the default 10% applies. Orders keep the rate
        they were placed with.
      </PageHeader>

      <div className="grid gap-8 xl:grid-cols-[1fr_340px]">
        <div>
          <div className="mb-4 flex flex-wrap gap-4">
            <Chips options={SCOPES} value={scope} onChange={setScope} allLabel="Any scope" />
            <Chips
              options={["ACTIVE", "INACTIVE"] as const}
              value={active}
              onChange={setActive}
              allLabel="Both"
            />
          </div>
          <QueryState query={query}>
            {(data) => (
              <>
                <DataTable
                  rows={data.items}
                  rowKey={(r) => r.id}
                  empty={
                    <EmptyState title="No rules">The default rate applies everywhere.</EmptyState>
                  }
                  columns={[
                    {
                      header: "Scope",
                      cell: (r) => (
                        <div>
                          <p className="font-bold">{humanize(r.scope)}</p>
                          <p className="text-ink-soft text-xs">
                            {r.scope === "CATEGORY" && r.category}
                            {r.scope === "SELLER" && <Mono>{r.sellerId}</Mono>}
                            {r.scope === "GLOBAL" && "everything"}
                          </p>
                        </div>
                      ),
                    },
                    {
                      header: "Rate",
                      align: "right",
                      cell: (r) => (
                        <span className="font-display text-xl font-black">
                          {formatBps(r.rateBps)}
                        </span>
                      ),
                    },
                    {
                      header: "State",
                      cell: (r) => <Stamp status={r.active ? "ACTIVE" : "INACTIVE"} />,
                    },
                    {
                      header: "Note",
                      cell: (r) => <span className="text-ink-soft text-xs">{r.note ?? "—"}</span>,
                    },
                    { header: "Updated", cell: (r) => formatDate(r.updatedAt) },
                    {
                      header: "",
                      align: "right",
                      cell: (r) => (
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="sm"
                            tone="paper"
                            onClick={() => {
                              setRate(String(r.rateBps / 100));
                              setNote(r.note ?? "");
                              setEditing(r);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            tone={r.active ? "danger" : "mint"}
                            busy={update.isPending && update.variables?.id === r.id}
                            onClick={() => update.mutate({ id: r.id, body: { active: !r.active } })}
                          >
                            {r.active ? "Turn off" : "Turn on"}
                          </Button>
                        </div>
                      ),
                    },
                  ]}
                />
                <Pagination meta={data.meta} onPage={setPage} />
              </>
            )}
          </QueryState>
        </div>
        <NewRuleForm />
      </div>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit rule">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (editing) {
              update.mutate({
                id: editing.id,
                body: {
                  rateBps: toBps(rate),
                  ...(note.trim() ? { note: note.trim() } : {}),
                },
              });
            }
          }}
        >
          <TextField
            label="Rate (%)"
            type="number"
            min="0"
            max="50"
            step="0.01"
            value={rate}
            onChange={(event) => setRate(event.target.value)}
            required
          />
          <TextField label="Note" value={note} onChange={(event) => setNote(event.target.value)} />
          <div className="flex justify-end">
            <Button type="submit" tone="ink" busy={update.isPending}>
              Save
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
