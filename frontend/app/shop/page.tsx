import type { Metadata } from "next";
import type { Product, ProductType } from "@/types/api";
import Link from "next/link";
import { ProductCard } from "@/components/shop/product-card";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { toQuery, type Page } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { CATEGORIES, PRODUCT_TYPE_LABELS } from "@/lib/constants";
import { env } from "@/lib/env";
import { toPaise } from "@/lib/format";
import { fetchProducts, type ProductQuery } from "@/services/catalog";

export const metadata: Metadata = { title: "Shop the bazaar" };

const TYPES = ["PHYSICAL", "DIGITAL", "SERVICE"] as const;
const SORTS = [
  { value: "", label: "Best match / newest" },
  { value: "newest", label: "Newest" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
] as const;

const text = (value: string | string[] | undefined) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const controlClass =
  "bg-card border-ink w-full rounded-[3px] border-2 px-3 py-2 text-sm focus:shadow-print-sm focus:outline-none";
const labelClass = "font-mono text-[11px] font-bold tracking-widest uppercase";

export default async function ShopPage({ searchParams }: PageProps<"/shop">) {
  const params = await searchParams;
  const q = text(params.q);
  const typeParam = text(params.type);
  const type = TYPES.find((t) => t === typeParam) as ProductType | undefined;
  const category = text(params.category);
  // "more from this stall" links from a product page
  const storeId = text(params.storeId);
  const min = text(params.min);
  const max = text(params.max);
  const inStock = text(params.inStock) === "true";
  const sortParam = text(params.sort);
  const sort = SORTS.find((s) => s.value && s.value === sortParam)?.value;
  const page = Math.max(1, Number(text(params.page)) || 1);

  const query: ProductQuery = {
    q,
    type,
    category,
    storeId,
    minPrice: min && Number(min) >= 0 ? toPaise(min) : undefined,
    maxPrice: max && Number(max) > 0 ? toPaise(max) : undefined,
    inStock: inStock || undefined,
    sort: sort || (q ? "relevance" : "newest"),
    page,
    limit: 24,
  };

  let result: Page<Product> | null = null;
  let error: unknown = null;
  try {
    result = await fetchProducts(query, env.serverApiUrl);
  } catch (cause) {
    error = cause;
  }

  // links keep every other filter and reset the page
  const current = { q, type, category, storeId, min, max, inStock: inStock || undefined, sort };
  const hrefWith = (changes: Record<string, string | number | undefined>) =>
    `/shop${toQuery({ ...current, ...changes })}`;

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <header className="mb-8">
        <p className="bg-ink text-card mb-3 inline-block -rotate-1 px-2 py-0.5 font-mono text-[11px] font-bold tracking-[0.2em] uppercase">
          The market board
        </p>
        <h1 className="font-display text-5xl leading-[0.95] font-black tracking-tight sm:text-6xl">
          {q ? (
            <>
              Looking for <span className="text-cobalt italic">“{q}”</span>
            </>
          ) : storeId ? (
            "From one stall"
          ) : type ? (
            PRODUCT_TYPE_LABELS[type]
          ) : (
            "Everything on the board"
          )}
        </h1>
      </header>

      <nav aria-label="Product type" className="mb-6 flex flex-wrap gap-2">
        {[undefined, ...TYPES].map((option) => (
          <Link
            key={option ?? "all"}
            href={hrefWith({ type: option, page: undefined })}
            aria-current={option === type ? "page" : undefined}
            className={cn(
              "border-ink rounded-full border-2 px-4 py-1.5 font-mono text-xs font-bold tracking-wider uppercase",
              option === type ? "bg-ink text-card -rotate-2" : "bg-card hover:bg-marigold-soft",
            )}
          >
            {option ? PRODUCT_TYPE_LABELS[option] : "All"}
          </Link>
        ))}
      </nav>

      <div className="grid gap-8 lg:grid-cols-[250px_1fr]">
        <form
          method="get"
          action="/shop"
          className="bg-card border-ink shadow-print h-fit space-y-4 rounded-[3px] border-2 p-4 lg:sticky lg:top-24"
        >
          <p className="font-display text-xl font-bold">Sift & sort</p>
          {type && <input type="hidden" name="type" value={type} />}
          {storeId && <input type="hidden" name="storeId" value={storeId} />}
          <label className="flex flex-col gap-1.5">
            <span className={labelClass}>Search</span>
            <input name="q" type="search" defaultValue={q} className={controlClass} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={labelClass}>Category</span>
            <select name="category" defaultValue={category ?? ""} className={controlClass}>
              <option value="">Any</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c.charAt(0).toUpperCase() + c.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1.5">
              <span className={labelClass}>Min ₹</span>
              <input
                name="min"
                type="number"
                min={0}
                step="1"
                defaultValue={min}
                className={controlClass}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={labelClass}>Max ₹</span>
              <input
                name="max"
                type="number"
                min={0}
                step="1"
                defaultValue={max}
                className={controlClass}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className={labelClass}>Sort</span>
            <select name="sort" defaultValue={sort ?? ""} className={controlClass}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              name="inStock"
              value="true"
              defaultChecked={inStock}
              className="accent-cobalt size-4"
            />
            In stock only
          </label>
          <div className="flex gap-2">
            <button type="submit" className={buttonClass("ink", "md", "flex-1")}>
              Apply
            </button>
            <Link
              href={type ? `/shop?type=${type}` : "/shop"}
              className={buttonClass("paper", "md")}
            >
              Reset
            </Link>
          </div>
        </form>

        <section aria-label="Products">
          {error || !result ? (
            <ErrorState error={error} />
          ) : result.items.length === 0 ? (
            <EmptyState title="Nothing matches">
              Try fewer filters or another word. New stalls open all the time.
            </EmptyState>
          ) : (
            <>
              <p className="text-ink-soft mb-4 font-mono text-xs tracking-wider uppercase">
                {result.meta.total} on the board
              </p>
              <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
                {result.items.map((product, index) => (
                  <ProductCard key={product.id} product={product} index={index} />
                ))}
              </div>
              {result.meta.totalPages > 1 && (
                <nav aria-label="Pages" className="mt-8 flex items-center justify-between gap-3">
                  {page > 1 ? (
                    <Link
                      href={hrefWith({ page: page - 1 })}
                      className={buttonClass("paper", "sm")}
                    >
                      ← Prev
                    </Link>
                  ) : (
                    <span />
                  )}
                  <span className="font-mono text-xs tracking-wider uppercase">
                    Page {result.meta.page} of {result.meta.totalPages}
                  </span>
                  {page < result.meta.totalPages ? (
                    <Link
                      href={hrefWith({ page: page + 1 })}
                      className={buttonClass("paper", "sm")}
                    >
                      Next →
                    </Link>
                  ) : (
                    <span />
                  )}
                </nav>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
