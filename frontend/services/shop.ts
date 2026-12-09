import type {
  Booking,
  BookingStatus,
  Cart,
  Checkout,
  CheckoutPreview,
  CustomerOrder,
  DownloadLink,
  OrderStatus,
  Payment,
  Refund,
  RefundRequest,
  RefundStatus,
  ShippingAddress,
  StartPaymentRequest,
  StartPaymentResponse,
  SwitchProviderRequest,
  VerifyPaymentRequest,
} from "@/types/api";
import { toQuery } from "@/lib/api-client";
import { http } from "@/lib/http";

// everything a buyer does: cart, checkout, payment, orders, refunds, bookings

export const cartApi = {
  get: () => http.get<Cart>("/cart"),
  add: (body: { productId: string; sku?: string; slotStart?: string; quantity?: number }) =>
    http.post<Cart>("/cart/items", body),
  setQuantity: (itemId: string, quantity: number) =>
    http.patch<Cart>(`/cart/items/${itemId}`, { quantity }),
  remove: (itemId: string) => http.del<Cart>(`/cart/items/${itemId}`),
  clear: () => http.del<Cart>("/cart"),
};

export const checkoutApi = {
  preview: (couponCodes: string[]) =>
    http.post<CheckoutPreview>("/checkout/preview", { couponCodes }),
  create: (
    body: { couponCodes: string[]; shippingAddress?: ShippingAddress },
    idempotencyKey: string,
  ) => http.post<Checkout>("/checkout", body, idempotencyKey),
  current: () => http.get<Checkout | null>("/checkout/current"),
  get: (id: string) => http.get<Checkout>(`/checkout/${id}`),
  cancel: (id: string) => http.post<Checkout>(`/checkout/${id}/cancel`),
};

export const paymentApi = {
  start: (body: StartPaymentRequest, idempotencyKey: string) =>
    http.post<StartPaymentResponse>("/payments", body, idempotencyKey),
  switchProvider: (id: string, body: SwitchProviderRequest, idempotencyKey: string) =>
    http.post<StartPaymentResponse>(`/payments/mine/${id}/switch-provider`, body, idempotencyKey),
  get: (id: string) => http.get<Payment>(`/payments/mine/${id}`),
  verify: (id: string, body: VerifyPaymentRequest) =>
    http.post<Payment>(`/payments/mine/${id}/verify`, body),
  reconcile: (id: string) => http.post<Payment>(`/payments/mine/${id}/reconcile`),
};

export const myOrdersApi = {
  list: (query: { page?: number; limit?: number; status?: OrderStatus } = {}) =>
    http.page<CustomerOrder>(`/orders/mine${toQuery(query)}`),
  get: (id: string) => http.get<CustomerOrder>(`/orders/mine/${id}`),
  download: (orderId: string, itemId: string) =>
    http.get<DownloadLink>(`/orders/mine/${orderId}/items/${itemId}/download`),
};

export const myRefundsApi = {
  request: (body: RefundRequest, idempotencyKey: string) =>
    http.post<Refund>("/refunds", body, idempotencyKey),
  list: (query: { page?: number; limit?: number; status?: RefundStatus; orderId?: string } = {}) =>
    http.page<Refund>(`/refunds/mine${toQuery(query)}`),
  get: (id: string) => http.get<Refund>(`/refunds/mine/${id}`),
  cancel: (id: string) => http.post<Refund>(`/refunds/mine/${id}/cancel`),
};

export const myBookingsApi = {
  list: (
    query: {
      page?: number;
      limit?: number;
      status?: BookingStatus;
      when?: "upcoming" | "past";
    } = {},
  ) => http.page<Booking>(`/bookings/mine${toQuery(query)}`),
  get: (id: string) => http.get<Booking>(`/bookings/mine/${id}`),
  cancel: (id: string, reason?: string) =>
    http.post<Booking>(`/bookings/mine/${id}/cancel`, reason ? { reason } : undefined),
  reschedule: (id: string, slotStart: string) =>
    http.post<Booking>(`/bookings/mine/${id}/reschedule`, { slotStart }),
};
