"use client";

import type { OwnerProduct } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { StoreFilter } from "@/components/seller/store-filter";
import { Button } from "@/components/ui/button";
import { BareInput, BareSelect } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/cn";
import { myProductsApi } from "@/services/seller";

type Variant = NonNullable<OwnerProduct["physical"]>["variants"][number];

// one line of the stock sheet, with its own little counter form
function StockRow({ product, variant }: { product: OwnerProduct; variant: Variant }) {
  const [mode, setMode] = useState<"adjust" | "set">("adjust");
  const [quantity, setQuantity] = useState("");
  const save = useAction(
    () => myProductsApi.setStock(product.id, variant.sku, { mode, quantity: Number(quantity) }),
    {
      success: `${variant.sku} recounted`,
      invalidate: [["seller", "products"]],
      onSuccess: () => setQuantity(""),
    },
  );
  const low = variant.available <= 3;

  return (
    <tr className={cn("border-ink/20 border-b border-dashed", low && "bg-tomato-soft/50")}>
      <td className="px-4 py-3">
        <Link
          href={`/seller/products/${product.id}`}
          className="font-bold underline-offset-4 hover:underline"
        >
          {product.title}
        </Link>
        <p className="text-ink-faint font-mono text-[11px]">
          {variant.sku} · {variant.title}
        </p>
      </td>
      <td className="px-4 py-3">
        <Stamp status={product.status} />
      </td>
      <td className="px-4 py-3 text-right font-mono tabular-nums">{variant.onHand}</td>
      <td className="px-4 py-3 text-right font-mono tabular-nums">{variant.reserved}</td>
      <td className="px-4 py-3 text-right">
        <span
          className={cn(
            "font-display text-lg font-black tabular-nums",
            low ? "text-tomato" : "text-mint",
          )}
        >
          {variant.available}
        </span>
      </td>
      <td className="px-4 py-3">
        <form
          className="flex items-center justify-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(undefined);
          }}
        >
          <BareSelect
            aria-label={`Mode for ${variant.sku}`}
            value={mode}
            onChange={(event) => setMode(event.target.value as "adjust" | "set")}
            options={[
              { value: "adjust", label: "± by" },
              { value: "set", label: "= set to" },
            ]}
            className="py-1 text-xs"
          />
          <BareInput
            aria-label={`Quantity for ${variant.sku}`}
            type="number"
            required
            min={mode === "set" ? 0 : undefined}
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            className="w-20 py-1 text-xs"
            placeholder={mode === "set" ? "40" : "+20"}
          />
          <Button
            type="submit"
            tone="ink"
            size="sm"
            busy={save.isPending}
            disabled={quantity === "" || (mode === "adjust" && Number(quantity) === 0)}
          >
            Save
          </Button>
        </form>
      </td>
    </tr>
  );
}

function Inventory() {
  const [page, setPage] = useState(1);
  const [storeId, setStoreId] = useState("");
  const query = useQuery({
    queryKey: ["seller", "products", "inventory", page, storeId],
    queryFn: () =>
      myProductsApi.list({ type: "PHYSICAL", page, limit: 25, storeId: storeId || undefined }),
  });

  return (
    <>
      <PageHeader
        kicker="Inventory"
        title="The stock sheet"
        actions={
          <StoreFilter
            value={storeId}
            onChange={(value) => {
              setStoreId(value);
              setPage(1);
            }}
          />
        }
      >
        On hand is what is on your shelf. Held is waiting in open checkouts. Shoppers can buy what
        is free. Adjust by a delivery (+20) or a loss (−3), or set a fresh count.
      </PageHeader>

      <QueryState query={query}>
        {(data) => {
          const rows = data.items.flatMap((product) =>
            (product.physical?.variants ?? []).map((variant) => ({ product, variant })),
          );
          if (rows.length === 0) {
            return (
              <EmptyState title="No goods to count">
                Physical products and their variants appear here.
              </EmptyState>
            );
          }
          return (
            <>
              <div className="border-ink bg-card shadow-print ruled overflow-x-auto rounded-[3px] border-2">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="bg-ink text-card">
                      {["Item", "Status", "On hand", "Held", "Free", "Recount"].map((header, i) => (
                        <th
                          key={header}
                          scope="col"
                          className={cn(
                            "px-4 py-2.5 font-mono text-[11px] font-bold tracking-widest uppercase",
                            i >= 2 ? "text-right" : "text-left",
                          )}
                        >
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ product, variant }) => (
                      <StockRow
                        key={`${product.id}-${variant.sku}`}
                        product={product}
                        variant={variant}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          );
        }}
      </QueryState>
    </>
  );
}

export default function SellerInventoryPage() {
  return (
    <SellerGate>
      <Inventory />
    </SellerGate>
  );
}
