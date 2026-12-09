import type { Product, ProductType, PublicStore, ServiceSlots } from "@/types/api";
import { apiRequest, toPage, toQuery, type Page } from "@/lib/api-client";
import { env } from "@/lib/env";

// public catalogue. works from server components (pass env.serverApiUrl) and the browser.

export interface ProductQuery {
  readonly q?: string;
  readonly type?: ProductType;
  readonly category?: string;
  readonly storeId?: string;
  readonly minPrice?: number;
  readonly maxPrice?: number;
  readonly inStock?: boolean;
  readonly sort?: "relevance" | "newest" | "price_asc" | "price_desc";
  readonly page?: number;
  readonly limit?: number;
}

export const fetchProducts = async (
  query: ProductQuery,
  baseUrl = env.publicApiUrl,
): Promise<Page<Product>> =>
  toPage(await apiRequest<Product[]>(baseUrl, `/products${toQuery(query)}`, { cache: "no-store" }));

export const fetchProduct = async (idOrSlug: string, baseUrl = env.publicApiUrl) =>
  (
    await apiRequest<Product>(baseUrl, `/products/${encodeURIComponent(idOrSlug)}`, {
      cache: "no-store",
    })
  ).data;

export const fetchSlots = async (
  idOrSlug: string,
  range: { from?: string; to?: string } = {},
  baseUrl = env.publicApiUrl,
) =>
  (
    await apiRequest<ServiceSlots>(
      baseUrl,
      `/products/${encodeURIComponent(idOrSlug)}/slots${toQuery(range)}`,
      { cache: "no-store" },
    )
  ).data;

export const fetchStore = async (slug: string, baseUrl = env.publicApiUrl) =>
  (
    await apiRequest<PublicStore>(baseUrl, `/stores/${encodeURIComponent(slug)}`, {
      cache: "no-store",
    })
  ).data;
