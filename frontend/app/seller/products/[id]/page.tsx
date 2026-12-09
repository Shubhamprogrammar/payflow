"use client";

import type { OwnerProduct } from "@/types/api";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  DetailsSection,
  DigitalSection,
  ImagesSection,
  PhysicalSection,
  ServiceSection,
} from "@/components/seller/product-sections";
import { SellerGate } from "@/components/seller/seller-gate";
import { useStoreName } from "@/components/seller/store-filter";
import { TypeTag } from "@/components/shop/product-card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDateTime, formatMoney } from "@/lib/format";
import { myProductsApi } from "@/services/seller";

const invalidate = [["seller", "products"]] as const;

function Lifecycle({ product }: { product: OwnerProduct }) {
  const options = { invalidate };
  const publish = useAction(() => myProductsApi.publish(product.id), {
    ...options,
    success: "Published. It is in the bazaar.",
  });
  const unpublish = useAction(() => myProductsApi.unpublish(product.id), {
    ...options,
    success: "Back to draft",
  });
  const archive = useAction(() => myProductsApi.archive(product.id), {
    ...options,
    success: "Archived",
  });
  const restore = useAction(() => myProductsApi.restore(product.id), {
    ...options,
    success: "Restored to draft",
  });

  switch (product.status) {
    case "DRAFT":
      return (
        <>
          <Button tone="mint" busy={publish.isPending} onClick={() => publish.mutate(undefined)}>
            Publish
          </Button>
          <Button tone="paper" busy={archive.isPending} onClick={() => archive.mutate(undefined)}>
            Archive
          </Button>
        </>
      );
    case "PUBLISHED":
      return (
        <>
          <Link
            href={`/products/${product.slug}`}
            className="border-ink bg-card rounded-full border-2 px-3 py-1.5 text-sm font-bold"
          >
            View in bazaar ↗
          </Link>
          <Button
            tone="paper"
            busy={unpublish.isPending}
            onClick={() => unpublish.mutate(undefined)}
          >
            Unpublish
          </Button>
          <Button tone="paper" busy={archive.isPending} onClick={() => archive.mutate(undefined)}>
            Archive
          </Button>
        </>
      );
    case "ARCHIVED":
      return (
        <Button tone="marigold" busy={restore.isPending} onClick={() => restore.mutate(undefined)}>
          Restore
        </Button>
      );
    default:
      return null;
  }
}

function ProductEditor({ id }: { id: string }) {
  const storeName = useStoreName();
  const query = useQuery({
    queryKey: ["seller", "products", "detail", id],
    queryFn: () => myProductsApi.get(id),
  });

  return (
    <QueryState query={query}>
      {(product) => {
        // re-seed every form when the server copy changes
        const key = product.updatedAt;
        return (
          <>
            <Link href="/seller/products" className="mb-4 inline-block text-sm font-bold underline">
              ← All products
            </Link>
            <PageHeader
              kicker={`${storeName(product.storeId)} · ${product.category}`}
              title={product.title}
              actions={<Lifecycle product={product} />}
            >
              <span className="flex flex-wrap items-center gap-3">
                <TypeTag type={product.type} />
                <Stamp status={product.status} />
                <span className="font-display text-xl font-black">
                  {formatMoney(product.pricePaise, product.currency)}
                </span>
                <span className="font-mono text-xs">
                  {product.publishedAt
                    ? `published ${formatDateTime(product.publishedAt)}`
                    : "never published"}
                </span>
              </span>
            </PageHeader>

            {product.status === "BLOCKED" && (
              <p className="bg-tomato-soft border-tomato mb-6 rounded-[3px] border-2 px-4 py-3 text-sm font-semibold">
                Blocked by the market{product.blockedReason ? `: ${product.blockedReason}` : ""}. It
                is hidden everywhere and cannot be published until a moderator unblocks it.
              </p>
            )}
            {product.status === "PUBLISHED" && !product.storeVisible && (
              <p className="bg-marigold-soft border-ink mb-6 rounded-[3px] border-2 px-4 py-3 text-sm font-semibold">
                Published, but its store is closed or suspended, so shoppers cannot see it.
              </p>
            )}

            <div className="space-y-6">
              <DetailsSection key={`details-${key}`} product={product} />
              <ImagesSection product={product} />
              {product.physical && <PhysicalSection key={`physical-${key}`} product={product} />}
              {product.digital && <DigitalSection key={`digital-${key}`} product={product} />}
              {product.service && <ServiceSection key={`service-${key}`} product={product} />}
            </div>
          </>
        );
      }}
    </QueryState>
  );
}

export default function SellerProductPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <SellerGate>
      <ProductEditor id={id} />
    </SellerGate>
  );
}
