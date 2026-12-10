import type { Metadata } from "next";
import type { Product } from "@/types/api";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { BuyBox } from "@/components/shop/buy-box";
import { Gallery } from "@/components/shop/gallery";
import { TypeTag } from "@/components/shop/product-card";
import { isApiClientError } from "@/lib/api-client";
import { env } from "@/lib/env";
import { formatBps } from "@/lib/format";
import { fetchProduct } from "@/services/catalog";

// one fetch per request, shared by the page and its metadata
const load = cache(async (slug: string): Promise<Product> => {
  try {
    return await fetchProduct(slug, env.serverApiUrl);
  } catch (error) {
    if (isApiClientError(error) && (error.status === 404 || error.status === 400)) notFound();
    throw error;
  }
});

export async function generateMetadata({
  params,
}: PageProps<"/products/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  try {
    const product = await load(slug);
    return { title: product.title, description: product.description.slice(0, 160) };
  } catch {
    return { title: "Product" };
  }
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function ProductPage({ params }: PageProps<"/products/[slug]">) {
  const { slug } = await params;
  const product = await load(slug);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-6 font-mono text-xs tracking-wider uppercase">
        <Link href="/shop" className="underline underline-offset-4">
          Shop
        </Link>{" "}
        /{" "}
        <Link href={`/shop?type=${product.type}`} className="underline underline-offset-4">
          {product.type.toLowerCase()}
        </Link>{" "}
        / <span className="text-ink-faint">{product.category}</span>
      </nav>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.1fr_1fr]">
        <Gallery product={product} />

        <div className="min-w-0 space-y-6">
          <div>
            <TypeTag type={product.type} />
            <h1 className="font-display mt-3 text-4xl leading-[0.95] font-black tracking-tight break-words sm:text-5xl">
              {product.title}
            </h1>
            {product.tags.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {product.tags.map((tag) => (
                  <li
                    key={tag}
                    className="bg-paper-deep rounded-full px-2 py-0.5 font-mono text-[11px]"
                  >
                    #{tag}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <BuyBox product={product} />

          <Link
            href={`/shop?storeId=${product.storeId}`}
            className="inline-block font-bold underline underline-offset-4"
          >
            More from this stall →
          </Link>
        </div>
      </div>

      <section className="mt-14 grid grid-cols-1 gap-8 lg:grid-cols-[1.4fr_1fr]">
        <div className="bg-card border-ink shadow-print rounded-[3px] border-2 p-6">
          <h2 className="font-display text-2xl font-bold">About it</h2>
          <div className="ruled mt-3 text-[15px] leading-9 whitespace-pre-line">
            {product.description || "The seller has not written a description yet."}
          </div>
        </div>
        <aside className="bg-marigold-soft border-ink shadow-print h-fit rounded-[3px] border-2 p-6 text-sm">
          <h2 className="font-display text-2xl font-bold">The small print</h2>
          <ul className="mt-3 space-y-2">
            <li>GST {formatBps(product.taxRateBps)} is included in the price.</li>
            {product.physical && (
              <li>Ships within {product.physical.shipping.processingDays} day(s) of payment.</li>
            )}
            {product.digital && <li>Download from your Pocket as soon as the payment clears.</li>}
            {product.service && (
              <>
                <li>
                  Open{" "}
                  {product.service.weekly
                    .map((w) => `${DAY_NAMES[w.day]} ${w.start}–${w.end}`)
                    .join(", ")}{" "}
                  ({product.service.timezone}).
                </li>
                <li>Book up to {product.service.bookingWindowDays} days ahead.</li>
              </>
            )}
            <li>Refunds are requested from your orders page.</li>
          </ul>
        </aside>
      </section>
    </div>
  );
}
