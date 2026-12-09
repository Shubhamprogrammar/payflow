import type { Metadata } from "next";
import type { Product, PublicStore } from "@/types/api";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ProductCard } from "@/components/shop/product-card";
import { EmptyState } from "@/components/ui/states";
import { isApiClientError } from "@/lib/api-client";
import { env } from "@/lib/env";
import { formatDate } from "@/lib/format";
import { fetchProducts, fetchStore } from "@/services/catalog";

const load = cache(async (slug: string): Promise<PublicStore> => {
  try {
    return await fetchStore(slug, env.serverApiUrl);
  } catch (error) {
    if (isApiClientError(error) && (error.status === 404 || error.status === 400)) notFound();
    throw error;
  }
});

export async function generateMetadata({ params }: PageProps<"/stores/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  try {
    return { title: (await load(slug)).name };
  } catch {
    return { title: "Store" };
  }
}

export default async function StorePage({ params }: PageProps<"/stores/[slug]">) {
  const { slug } = await params;
  const store = await load(slug);
  let products: readonly Product[] = [];
  try {
    products = (await fetchProducts({ storeId: store.id, limit: 48 }, env.serverApiUrl)).items;
  } catch {
    products = [];
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <header className="bg-cobalt text-card border-ink shadow-print-lg relative mb-10 overflow-hidden rounded-[3px] border-2 p-8">
        <div className="halftone absolute inset-0 opacity-30" aria-hidden />
        <div className="relative flex flex-wrap items-center gap-6">
          {store.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- logos come from seller storage
            <img
              src={store.logoUrl}
              alt=""
              className="border-ink bg-card size-24 -rotate-3 rounded-full border-2 object-cover"
            />
          ) : (
            <span
              aria-hidden
              className="bg-marigold text-ink border-ink font-display grid size-24 -rotate-3 place-items-center rounded-full border-2 text-5xl font-black italic"
            >
              {store.name.slice(0, 1)}
            </span>
          )}
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-bold tracking-[0.2em] uppercase opacity-80">
              Stall · {store.city}, {store.country} · since {formatDate(store.createdAt)}
            </p>
            <h1 className="font-display text-5xl font-black tracking-tight">{store.name}</h1>
            {store.description && <p className="mt-2 max-w-2xl opacity-90">{store.description}</p>}
            <a
              href={`mailto:${store.supportEmail}`}
              className="mt-2 inline-block text-sm underline"
            >
              {store.supportEmail}
            </a>
          </div>
        </div>
      </header>

      {products.length === 0 ? (
        <EmptyState title="This stall's shelves are empty">Check back soon.</EmptyState>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {products.map((product, index) => (
            <ProductCard key={product.id} product={product} index={index} />
          ))}
        </div>
      )}
    </div>
  );
}
