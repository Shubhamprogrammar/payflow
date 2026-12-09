"use client";

import type { Product, Store, StoreStatus } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { Mono, Toolbar, ToolbarLabel } from "@/components/admin/toolbar";
import { TypeTag } from "@/components/shop/product-card";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { BareInput } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDate, formatMoney } from "@/lib/format";
import { moderationApi } from "@/services/admin";
import { fetchProducts } from "@/services/catalog";

const STORE_STATUSES: StoreStatus[] = ["ACTIVE", "INACTIVE", "SUSPENDED"];

function StoresSection() {
  const [status, setStatus] = useState<StoreStatus | "">("");
  const [page, setPage] = useState(1);
  const [suspendFor, setSuspendFor] = useState<Store | null>(null);
  const query = useQuery({
    queryKey: ["admin", "stores", status, page],
    queryFn: () => moderationApi.stores({ page, status: status || undefined }),
  });
  const invalidate = [["admin", "stores"]] as const;
  const suspend = useAction(
    ({ id, reason }: { id: string; reason: string }) => moderationApi.suspendStore(id, reason),
    { success: "Store suspended", invalidate, onSuccess: () => setSuspendFor(null) },
  );
  const reinstate = useAction(moderationApi.reinstateStore, {
    success: "Store reinstated",
    invalidate,
  });

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-black">Stores</h2>
        <Chips
          options={STORE_STATUSES}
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
              empty={<EmptyState title="No stores here" />}
              columns={[
                {
                  header: "Store",
                  cell: (s) => (
                    <div>
                      <Link href={`/stores/${s.slug}`} className="font-bold hover:underline">
                        {s.name}
                      </Link>
                      <p className="text-ink-soft text-xs">
                        {s.city}, {s.country} · {s.supportEmail}
                      </p>
                    </div>
                  ),
                },
                {
                  header: "Status",
                  cell: (s) => (
                    <div>
                      <Stamp status={s.status} />
                      {s.suspendedReason && (
                        <p className="text-ink-soft mt-1 max-w-56 text-xs">{s.suspendedReason}</p>
                      )}
                    </div>
                  ),
                },
                { header: "Seller", cell: (s) => <Mono>{s.sellerId}</Mono> },
                { header: "Opened", cell: (s) => formatDate(s.createdAt) },
                {
                  header: "",
                  align: "right",
                  cell: (s) =>
                    s.status === "SUSPENDED" ? (
                      <Button
                        size="sm"
                        tone="mint"
                        busy={reinstate.isPending && reinstate.variables === s.id}
                        onClick={() => reinstate.mutate(s.id)}
                      >
                        Reinstate
                      </Button>
                    ) : (
                      <Button size="sm" tone="danger" onClick={() => setSuspendFor(s)}>
                        Suspend
                      </Button>
                    ),
                },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
      <ReasonDialog
        open={Boolean(suspendFor)}
        title={`Suspend ${suspendFor?.name ?? ""}`}
        hint="The store and its products disappear from the bazaar."
        confirm="Suspend store"
        busy={suspend.isPending}
        onClose={() => setSuspendFor(null)}
        onSubmit={(reason) => suspendFor && suspend.mutate({ id: suspendFor.id, reason })}
      />
    </section>
  );
}

function ProductsSection() {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [blockFor, setBlockFor] = useState<Product | null>(null);
  const [unblockId, setUnblockId] = useState("");
  const query = useQuery({
    queryKey: ["admin", "catalog-products", q, page],
    queryFn: () => fetchProducts({ q: q || undefined, page, limit: 20 }),
  });
  const invalidate = [["admin", "catalog-products"]] as const;
  const block = useAction(
    ({ id, reason }: { id: string; reason: string }) => moderationApi.blockProduct(id, reason),
    { success: "Product blocked", invalidate, onSuccess: () => setBlockFor(null) },
  );
  const unblock = useAction(moderationApi.unblockProduct, {
    success: "Product unblocked (back to draft)",
    invalidate,
    onSuccess: () => setUnblockId(""),
  });

  return (
    <section className="space-y-4">
      <h2 className="font-display text-2xl font-black">Products</h2>
      <Toolbar>
        <form
          className="flex flex-1 items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setQ(typed.trim());
            setPage(1);
          }}
        >
          <ToolbarLabel label="Search the public catalogue">
            <BareInput
              type="search"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              className="min-w-64"
            />
          </ToolbarLabel>
          <Button type="submit" size="sm">
            Search
          </Button>
        </form>
      </Toolbar>
      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(p) => p.id}
              empty={<EmptyState title="Nothing listed matches" />}
              columns={[
                {
                  header: "Product",
                  cell: (p) => (
                    <div>
                      <Link href={`/products/${p.slug}`} className="font-bold hover:underline">
                        {p.title}
                      </Link>
                      <p className="mt-0.5">
                        <Mono>{p.id}</Mono>
                      </p>
                    </div>
                  ),
                },
                { header: "Type", cell: (p) => <TypeTag type={p.type} /> },
                { header: "Category", cell: (p) => p.category },
                {
                  header: "Price",
                  align: "right",
                  cell: (p) => formatMoney(p.pricePaise, p.currency),
                },
                {
                  header: "",
                  align: "right",
                  cell: (p) => (
                    <Button size="sm" tone="danger" onClick={() => setBlockFor(p)}>
                      Block
                    </Button>
                  ),
                },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>

      <Card tone="paper">
        <CardHeader title="Unblock a product" />
        <form
          className="flex flex-wrap items-end gap-3 p-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (unblockId.trim()) unblock.mutate(unblockId.trim());
          }}
        >
          <p className="text-ink-soft w-full text-sm">
            Blocked products are hidden from the list above. Paste the product id; it goes back to
            draft and the seller can publish it again.
          </p>
          <BareInput
            value={unblockId}
            onChange={(event) => setUnblockId(event.target.value)}
            placeholder="Product id"
            className="max-w-sm font-mono"
            required
          />
          <Button type="submit" tone="mint" busy={unblock.isPending}>
            Unblock
          </Button>
        </form>
      </Card>

      <ReasonDialog
        open={Boolean(blockFor)}
        title={`Block “${blockFor?.title ?? ""}”`}
        hint="Hidden everywhere; the seller cannot publish, restore or archive it."
        confirm="Block product"
        busy={block.isPending}
        onClose={() => setBlockFor(null)}
        onSubmit={(reason) => blockFor && block.mutate({ id: blockFor.id, reason })}
      />
    </section>
  );
}

export default function AdminCatalogPage() {
  return (
    <>
      <PageHeader kicker="Market" title="Stores & products">
        Moderation desk. Suspending a store or blocking a product takes it off the bazaar at once.
      </PageHeader>
      <div className="space-y-12">
        <StoresSection />
        <div className="dotted-rule" />
        <ProductsSection />
      </div>
    </>
  );
}
