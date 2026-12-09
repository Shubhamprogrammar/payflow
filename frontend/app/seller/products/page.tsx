"use client";

import type { OwnerProduct, ProductStatus, ProductType } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { StoreFilter, useStoreName } from "@/components/seller/store-filter";
import { ProductImage, TypeTag } from "@/components/shop/product-card";
import { ButtonLink } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { PRODUCT_TYPE_LABELS } from "@/lib/constants";
import { formatDate, formatMoney } from "@/lib/format";
import { myProductsApi } from "@/services/seller";

const STATUSES: readonly ProductStatus[] = ["DRAFT", "PUBLISHED", "ARCHIVED", "BLOCKED"];
const TYPES: readonly ProductType[] = ["PHYSICAL", "DIGITAL", "SERVICE"];

const stockText = (product: OwnerProduct) => {
  if (product.physical) {
    const available = product.physical.variants.reduce((sum, v) => sum + v.available, 0);
    return `${available} in stock · ${product.physical.variants.length} variant${
      product.physical.variants.length === 1 ? "" : "s"
    }`;
  }
  if (product.digital) return product.digital.file ? "File attached" : "No file yet";
  if (product.service) return `${product.service.durationMinutes} min sessions`;
  return "—";
};

function Products() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<ProductStatus | "">("");
  const [type, setType] = useState<ProductType | "">("");
  const [storeId, setStoreId] = useState("");
  const storeName = useStoreName();

  const query = useQuery({
    queryKey: ["seller", "products", "list", page, status, type, storeId],
    queryFn: () =>
      myProductsApi.list({
        page,
        status: status || undefined,
        type: type || undefined,
        storeId: storeId || undefined,
      }),
  });

  const reset =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setPage(1);
    };

  return (
    <>
      <PageHeader
        kicker="Products"
        title="On your shelves"
        actions={
          <ButtonLink href="/seller/products/new" tone="rose">
            + New product
          </ButtonLink>
        }
      >
        Drafts are only visible to you. Publish a product to put it in the bazaar.
      </PageHeader>

      <div className="mb-6 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Chips
            options={TYPES}
            value={type}
            onChange={reset(setType)}
            allLabel="Every type"
            label={(value) => PRODUCT_TYPE_LABELS[value]}
          />
          <StoreFilter value={storeId} onChange={reset(setStoreId)} />
        </div>
        <Chips
          options={STATUSES}
          value={status}
          onChange={reset(setStatus)}
          allLabel="Any status"
        />
      </div>

      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(product) => product.id}
              rowHref={(product) => `/seller/products/${product.id}`}
              empty={
                <EmptyState
                  title="Nothing on this shelf"
                  action={
                    <ButtonLink href="/seller/products/new" tone="rose">
                      List a product
                    </ButtonLink>
                  }
                >
                  Try another filter, or list something new.
                </EmptyState>
              }
              columns={[
                {
                  header: "Product",
                  cell: (product) => (
                    <div className="flex items-center gap-3">
                      <div className="border-ink size-12 shrink-0 overflow-hidden rounded-[3px] border-2">
                        <ProductImage product={product} />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-bold">{product.title}</p>
                        <p className="text-ink-faint font-mono text-[11px]">
                          {storeName(product.storeId)} · {product.category}
                        </p>
                      </div>
                    </div>
                  ),
                },
                { header: "Type", cell: (product) => <TypeTag type={product.type} /> },
                {
                  header: "Status",
                  cell: (product) => (
                    <div className="flex flex-col items-start gap-1">
                      <Stamp status={product.status} />
                      {product.status === "PUBLISHED" && !product.storeVisible && (
                        <span className="text-tomato text-[11px] font-semibold">store hidden</span>
                      )}
                    </div>
                  ),
                },
                {
                  header: "Stock",
                  cell: (product) => <span className="text-xs">{stockText(product)}</span>,
                },
                {
                  header: "Price",
                  align: "right",
                  cell: (product) => formatMoney(product.pricePaise, product.currency),
                },
                {
                  header: "Updated",
                  align: "right",
                  cell: (product) => (
                    <span className="font-mono text-xs">{formatDate(product.updatedAt)}</span>
                  ),
                },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}

export default function SellerProductsPage() {
  return (
    <SellerGate>
      <Products />
    </SellerGate>
  );
}
