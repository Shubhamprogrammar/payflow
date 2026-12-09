import type {
  Booking,
  BookingStatus,
  Coupon,
  LedgerEntry,
  OrderStatus,
  OwnerProduct,
  ProductStatus,
  ProductType,
  RefundStatus,
  SellerAnalytics,
  SellerEarnings,
  SellerOrder,
  SellerRefund,
  Store,
  Transfer,
  TransferStatus,
} from "@/types/api";
import { toQuery } from "@/lib/api-client";
import { http } from "@/lib/http";

// everything a seller manages in "The Stall"

export interface StoreInput {
  name: string;
  slug?: string;
  description?: string;
  supportEmail: string;
  address: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
}

const upload = (file: File) => {
  const form = new FormData();
  form.append("file", file);
  return form;
};

export const myStoresApi = {
  list: () => http.get<Store[]>("/stores/mine"),
  create: (body: StoreInput) => http.post<Store>("/stores", body),
  update: (id: string, body: Partial<Omit<StoreInput, "slug">>) =>
    http.patch<Store>(`/stores/${id}`, body),
  open: (id: string) => http.post<Store>(`/stores/${id}/open`),
  close: (id: string) => http.post<Store>(`/stores/${id}/close`),
  uploadLogo: (id: string, file: File) => http.post<Store>(`/stores/${id}/logo`, upload(file)),
};

export interface VariantInput {
  sku: string;
  title: string;
  options?: { name: string; value: string }[];
  pricePaise: number;
  compareAtPricePaise?: number | null;
  weightGrams?: number | null;
  stock?: number;
}

// the create body is shaped by type; see api-specification.md "Seller" products
export type ProductInput = Record<string, unknown>;

export const myProductsApi = {
  list: (
    query: {
      page?: number;
      limit?: number;
      storeId?: string;
      status?: ProductStatus;
      type?: ProductType;
    } = {},
  ) => http.page<OwnerProduct>(`/products/mine${toQuery(query)}`),
  get: (id: string) => http.get<OwnerProduct>(`/products/mine/${id}`),
  create: (body: ProductInput) => http.post<OwnerProduct>("/products", body),
  update: (id: string, body: ProductInput) => http.patch<OwnerProduct>(`/products/${id}`, body),
  publish: (id: string) => http.post<OwnerProduct>(`/products/${id}/publish`),
  unpublish: (id: string) => http.post<OwnerProduct>(`/products/${id}/unpublish`),
  archive: (id: string) => http.post<OwnerProduct>(`/products/${id}/archive`),
  restore: (id: string) => http.post<OwnerProduct>(`/products/${id}/restore`),
  addVariant: (id: string, body: VariantInput) =>
    http.post<OwnerProduct>(`/products/${id}/variants`, body),
  updateVariant: (id: string, sku: string, body: Partial<Omit<VariantInput, "sku" | "stock">>) =>
    http.patch<OwnerProduct>(`/products/${id}/variants/${encodeURIComponent(sku)}`, body),
  deleteVariant: (id: string, sku: string) =>
    http.del<OwnerProduct>(`/products/${id}/variants/${encodeURIComponent(sku)}`),
  setStock: (id: string, sku: string, body: { mode: "set" | "adjust"; quantity: number }) =>
    http.patch<OwnerProduct>(`/products/${id}/variants/${encodeURIComponent(sku)}/stock`, body),
  addImage: (id: string, file: File) =>
    http.post<OwnerProduct>(`/products/${id}/images`, upload(file)),
  deleteImage: (id: string, imageId: string) =>
    http.del<OwnerProduct>(`/products/${id}/images${toQuery({ imageId })}`),
  uploadFile: (id: string, file: File) =>
    http
      .raw<OwnerProduct>("PUT", `/products/${id}/file`, { body: upload(file) })
      .then((r) => r.data),
  fileUrl: (id: string) =>
    http.get<{ url: string; fileName: string; expiresAt: string }>(
      `/products/${id}/file/download-url`,
    ),
};

export const sellingOrdersApi = {
  list: (query: { page?: number; limit?: number; status?: OrderStatus; storeId?: string } = {}) =>
    http.page<SellerOrder>(`/orders/selling${toQuery(query)}`),
  get: (id: string) => http.get<SellerOrder>(`/orders/selling/${id}`),
};

export const sellingRefundsApi = {
  list: (query: { page?: number; limit?: number; status?: RefundStatus; orderId?: string } = {}) =>
    http.page<SellerRefund>(`/refunds/selling${toQuery(query)}`),
  approve: (id: string, note?: string) =>
    http.post<SellerRefund>(`/refunds/${id}/approve`, note ? { note } : {}),
  reject: (id: string, note: string) => http.post<SellerRefund>(`/refunds/${id}/reject`, { note }),
};

export const couponsApi = {
  list: (query: { page?: number; limit?: number; storeId?: string } = {}) =>
    http.page<Coupon>(`/coupons/mine${toQuery(query)}`),
  create: (body: Record<string, unknown>) => http.post<Coupon>("/coupons", body),
  update: (
    id: string,
    body: Partial<{
      active: boolean;
      expiresAt: string | null;
      usageLimit: number | null;
      minOrderPaise: number;
    }>,
  ) => http.patch<Coupon>(`/coupons/${id}`, body),
};

export const sellingBookingsApi = {
  list: (
    query: {
      page?: number;
      limit?: number;
      status?: BookingStatus;
      productId?: string;
      from?: string;
      to?: string;
    } = {},
  ) => http.page<Booking>(`/bookings/selling${toQuery(query)}`),
  get: (id: string) => http.get<Booking>(`/bookings/selling/${id}`),
  cancel: (id: string, reason?: string) =>
    http.post<Booking>(`/bookings/selling/${id}/cancel`, reason ? { reason } : {}),
  reschedule: (id: string, slotStart: string) =>
    http.post<Booking>(`/bookings/selling/${id}/reschedule`, { slotStart }),
  complete: (id: string) => http.post<Booking>(`/bookings/selling/${id}/complete`),
  noShow: (id: string) => http.post<Booking>(`/bookings/selling/${id}/no-show`),
};

export const earningsApi = {
  summary: () => http.get<SellerEarnings[]>("/earnings"),
  entries: (query: { page?: number; limit?: number; currency?: string; kind?: string } = {}) =>
    http.page<LedgerEntry>(`/earnings/entries${toQuery(query)}`),
  payouts: (query: { page?: number; limit?: number; status?: TransferStatus } = {}) =>
    http.page<Transfer>(`/settlements/mine${toQuery(query)}`),
};

export interface AnalyticsQuery {
  from?: string;
  to?: string;
  interval?: "day" | "week" | "month";
  currency?: string;
}

export const sellerAnalyticsApi = {
  get: (query: AnalyticsQuery = {}) =>
    http.get<SellerAnalytics>(`/analytics/seller${toQuery(query)}`),
};
