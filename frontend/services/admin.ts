import type {
  AdminPayment,
  AdminRefund,
  AuditLogEntry,
  Booking,
  BookingStatus,
  CommissionRule,
  CommissionScope,
  LedgerAccount,
  LedgerEntry,
  LedgerJournal,
  OrderStatus,
  Payment,
  PaymentMethod,
  PaymentProviderConfig,
  PaymentProviderName,
  PaymentStatus,
  PlatformAnalytics,
  ReconciliationItem,
  ReconciliationRun,
  RefundRequest,
  RefundStatus,
  RoutingPreview,
  Seller,
  SellerOrder,
  SellerPayouts,
  SellerStatus,
  Settlement,
  SettlementPreview,
  SettlementStatus,
  SettlementWithTransfers,
  Store,
  StoreStatus,
  SystemStatus,
  Transfer,
  TransferStatus,
  TrialBalance,
  User,
  UserRole,
  UserStatus,
  WebhookEvent,
  OwnerProduct,
  ProductStatus,
  ProductType,
} from "@/types/api";
import { toQuery } from "@/lib/api-client";
import { http } from "@/lib/http";
import type { AnalyticsQuery } from "@/services/seller";

// everything the "Back Office" (admins) can do

type Paging = { page?: number; limit?: number };

export const usersApi = {
  list: (query: Paging & { role?: UserRole; status?: UserStatus; search?: string } = {}) =>
    http.page<User>(`/users${toQuery(query)}`),
  get: (id: string) => http.get<User>(`/users/${id}`),
  setRole: (id: string, role: UserRole) => http.patch<User>(`/users/${id}/role`, { role }),
  suspend: (id: string, reason: string) => http.post<User>(`/users/${id}/suspend`, { reason }),
  reactivate: (id: string) => http.post<User>(`/users/${id}/reactivate`),
};

export const sellersApi = {
  list: (query: Paging & { status?: SellerStatus } = {}) =>
    http.page<Seller>(`/sellers${toQuery(query)}`),
  get: (id: string) => http.get<Seller>(`/sellers/${id}`),
  approve: (id: string) => http.post<Seller>(`/sellers/${id}/approve`),
  reject: (id: string, reason: string) => http.post<Seller>(`/sellers/${id}/reject`, { reason }),
  suspend: (id: string, reason: string) => http.post<Seller>(`/sellers/${id}/suspend`, { reason }),
  reactivate: (id: string) => http.post<Seller>(`/sellers/${id}/reactivate`),
};

export const moderationApi = {
  stores: (query: Paging & { status?: StoreStatus } = {}) =>
    http.page<Store>(`/stores${toQuery(query)}`),
  suspendStore: (id: string, reason: string) =>
    http.post<Store>(`/stores/${id}/suspend`, { reason }),
  reinstateStore: (id: string) => http.post<Store>(`/stores/${id}/reinstate`),
  // every product, also drafts and blocked ones
  products: (
    query: Paging & { status?: ProductStatus; type?: ProductType; storeId?: string } = {},
  ) => http.page<OwnerProduct>(`/admin/products${toQuery(query)}`),
  blockProduct: (id: string, reason: string) =>
    http.post<OwnerProduct>(`/products/${id}/block`, { reason }),
  unblockProduct: (id: string) => http.post<OwnerProduct>(`/products/${id}/unblock`),
};

export const allOrdersApi = {
  list: (
    query: Paging & {
      status?: OrderStatus;
      storeId?: string;
      sellerId?: string;
      customerId?: string;
    } = {},
  ) => http.page<SellerOrder>(`/orders${toQuery(query)}`),
  get: (id: string) => http.get<SellerOrder>(`/orders/${id}`),
};

export const commissionsApi = {
  list: (query: Paging & { scope?: CommissionScope; active?: boolean } = {}) =>
    http.page<CommissionRule>(`/commissions${toQuery(query)}`),
  create: (body: {
    scope: CommissionScope;
    rateBps: number;
    category?: string;
    sellerId?: string;
    note?: string;
  }) => http.post<CommissionRule>("/commissions", body),
  update: (id: string, body: Partial<{ rateBps: number; active: boolean; note: string }>) =>
    http.patch<CommissionRule>(`/commissions/${id}`, body),
};

export const allPaymentsApi = {
  list: (query: Paging & { status?: PaymentStatus; userId?: string; checkoutId?: string } = {}) =>
    http.page<Payment>(`/payments${toQuery(query)}`),
  get: (id: string) => http.get<AdminPayment>(`/payments/${id}`),
  reconcile: (id: string) => http.post<AdminPayment>(`/payments/${id}/reconcile`),
};

export const providersApi = {
  list: () => http.get<PaymentProviderConfig[]>("/payment-providers"),
  routingPreview: (query: { currency: string; country?: string; method?: PaymentMethod }) =>
    http.get<RoutingPreview>(`/payment-providers/routing-preview${toQuery(query)}`),
  update: (
    provider: PaymentProviderName,
    body: Partial<{
      enabled: boolean;
      priority: number;
      currencies: string[];
      countries: string[];
      methods: PaymentMethod[];
    }>,
  ) => http.patch<PaymentProviderConfig>(`/payment-providers/${provider}`, body),
  resetHealth: (provider: PaymentProviderName) =>
    http.post<PaymentProviderConfig>(`/payment-providers/${provider}/reset-health`),
};

export const allRefundsApi = {
  list: (
    query: Paging & {
      status?: RefundStatus;
      kind?: "ORDER" | "RECOVERY";
      orderId?: string;
      paymentId?: string;
    } = {},
  ) => http.page<AdminRefund>(`/refunds${toQuery(query)}`),
  get: (id: string) => http.get<AdminRefund>(`/refunds/${id}`),
  issue: (body: RefundRequest, idempotencyKey: string) =>
    http.post<AdminRefund>("/refunds/issue", body, idempotencyKey),
  approve: (id: string, note?: string) =>
    http.post<AdminRefund>(`/refunds/${id}/approve`, note ? { note } : {}),
  reject: (id: string, note: string) => http.post<AdminRefund>(`/refunds/${id}/reject`, { note }),
  retry: (id: string) => http.post<AdminRefund>(`/refunds/${id}/retry`),
  sync: (id: string) => http.post<AdminRefund>(`/refunds/${id}/sync`),
};

export const webhooksApi = {
  list: (
    query: Paging & {
      provider?: PaymentProviderName;
      status?: WebhookEvent["status"];
      type?: string;
    } = {},
  ) => http.page<WebhookEvent>(`/webhook-events${toQuery(query)}`),
  get: (id: string) => http.get<WebhookEvent>(`/webhook-events/${id}`),
  replay: (id: string) => http.post<WebhookEvent>(`/webhook-events/${id}/replay`),
};

// GET /ledger/integrity: each problem list holds at most 100 items
export interface LedgerIntegrity {
  readonly ok: boolean;
  readonly unbalancedJournals: readonly {
    readonly id: string;
    readonly key: string;
    readonly totalPaise: number;
    readonly debitsPaise: number;
    readonly creditsPaise: number;
  }[];
  // ids of entries whose journal is missing
  readonly orphanEntries: readonly string[];
  readonly currencies: readonly {
    readonly currency: string;
    readonly debitsPaise: number;
    readonly creditsPaise: number;
    readonly balanced: boolean;
  }[];
  readonly sellerBalanceMismatches: readonly {
    readonly sellerId: string;
    readonly currency: string;
    // null when the seller has ledger lines but no stored balance yet
    readonly storedPaise: number | null;
    readonly ledgerPaise: number;
  }[];
  readonly outbox: {
    readonly pending: number;
    readonly failing: number;
    readonly oldestPendingAt: string | null;
  };
}

export interface CommissionReport {
  readonly currency: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly sellers: readonly {
    readonly sellerId: string;
    readonly chargedPaise: number;
    readonly reversedPaise: number;
    readonly netPaise: number;
  }[];
  readonly totalNetPaise: number;
}

export const ledgerApi = {
  accounts: (query: Paging & { currency?: string; code?: string; sellerId?: string } = {}) =>
    http.page<LedgerAccount>(`/ledger/accounts${toQuery(query)}`),
  journals: (
    query: Paging & {
      kind?: string;
      currency?: string;
      sourceType?: string;
      sourceId?: string;
      sellerId?: string;
      orderId?: string;
      from?: string;
      to?: string;
    } = {},
  ) => http.page<LedgerJournal>(`/ledger/journals${toQuery(query)}`),
  journal: (id: string) => http.get<LedgerJournal>(`/ledger/journals/${id}`),
  entries: (
    query: Paging & {
      accountId?: string;
      code?: string;
      kind?: string;
      currency?: string;
      sellerId?: string;
      orderId?: string;
    } = {},
  ) => http.page<LedgerEntry>(`/ledger/entries${toQuery(query)}`),
  trialBalance: (currency: string, to?: string) =>
    http.get<TrialBalance>(`/ledger/trial-balance${toQuery({ currency, to })}`),
  commissions: (query: { currency: string; sellerId?: string; from?: string; to?: string }) =>
    http.get<CommissionReport>(`/ledger/commissions${toQuery(query)}`),
  integrity: () => http.get<LedgerIntegrity>("/ledger/integrity"),
  verifyBalances: () =>
    http.get<{
      checked: number;
      mismatches: {
        sellerId: string;
        currency: string;
        storedPaise: number | null;
        ledgerPaise: number;
      }[];
    }>("/ledger/seller-balances/verify"),
  rebuildBalances: () =>
    http.post<{ rebuilt: number; mismatchesFixed: number }>("/ledger/seller-balances/rebuild"),
  adjust: (
    body: {
      currency: string;
      reason: string;
      lines: {
        account: string;
        side: "DEBIT" | "CREDIT";
        amountPaise: number;
        sellerId?: string;
        orderId?: string;
      }[];
    },
    idempotencyKey: string,
  ) => http.post<LedgerJournal>("/ledger/journals", body, idempotencyKey),
  reverse: (id: string, reason: string, idempotencyKey: string) =>
    http.post<LedgerJournal>(`/ledger/journals/${id}/reverse`, { reason }, idempotencyKey),
};

export const settlementsApi = {
  preview: () => http.get<SettlementPreview>("/settlements/preview"),
  run: (idempotencyKey: string) =>
    http.post<SettlementWithTransfers>("/settlements", {}, idempotencyKey),
  list: (query: Paging & { status?: SettlementStatus } = {}) =>
    http.page<Settlement>(`/settlements${toQuery(query)}`),
  get: (id: string) => http.get<SettlementWithTransfers>(`/settlements/${id}`),
  transfers: (
    query: Paging & { status?: TransferStatus; sellerId?: string; settlementId?: string } = {},
  ) => http.page<Transfer>(`/settlements/transfers${toQuery(query)}`),
  transfer: (id: string) => http.get<Transfer>(`/settlements/transfers/${id}`),
  syncTransfer: (id: string) => http.post<Transfer>(`/settlements/transfers/${id}/sync`),
  cancelTransfer: (id: string) => http.post<Transfer>(`/settlements/transfers/${id}/cancel`),
  seller: (sellerId: string) => http.get<SellerPayouts>(`/settlements/sellers/${sellerId}`),
  setPayoutAccount: (sellerId: string, routeAccountId: string | null) =>
    http.put<SellerPayouts>(`/settlements/sellers/${sellerId}/payout-account`, { routeAccountId }),
  hold: (sellerId: string, reason: string) =>
    http.post<SellerPayouts>(`/settlements/sellers/${sellerId}/hold`, { reason }),
  release: (sellerId: string) =>
    http.post<SellerPayouts>(`/settlements/sellers/${sellerId}/release`),
};

export const reconciliationApi = {
  run: (body: { from: string; to: string }) =>
    http.post<ReconciliationRun>("/reconciliation/runs", body),
  runs: (query: Paging = {}) =>
    http.page<ReconciliationRun>(`/reconciliation/runs${toQuery(query)}`),
  getRun: (id: string) => http.get<ReconciliationRun>(`/reconciliation/runs/${id}`),
  items: (
    query: Paging & {
      runId?: string;
      status?: ReconciliationItem["status"];
      kind?: string;
      issue?: string;
      provider?: string;
    } = {},
  ) => http.page<ReconciliationItem>(`/reconciliation/items${toQuery(query)}`),
  reprocess: (id: string) => http.post<ReconciliationItem>(`/reconciliation/items/${id}/reprocess`),
  resolve: (id: string, body: { status: "RESOLVED" | "IGNORED"; note: string }) =>
    http.post<ReconciliationItem>(`/reconciliation/items/${id}/resolve`, body),
};

export const allBookingsApi = {
  list: (
    query: Paging & {
      status?: BookingStatus;
      productId?: string;
      sellerId?: string;
      customerId?: string;
      from?: string;
      to?: string;
    } = {},
  ) => http.page<Booking>(`/bookings${toQuery(query)}`),
  get: (id: string) => http.get<Booking>(`/bookings/${id}`),
  cancel: (id: string, reason?: string) =>
    http.post<Booking>(`/bookings/${id}/cancel`, reason ? { reason } : {}),
  reschedule: (id: string, slotStart: string) =>
    http.post<Booking>(`/bookings/${id}/reschedule`, { slotStart }),
  complete: (id: string) => http.post<Booking>(`/bookings/${id}/complete`),
  noShow: (id: string) => http.post<Booking>(`/bookings/${id}/no-show`),
};

export const systemApi = {
  auditLogs: (query: Paging & { actorId?: string; targetId?: string; action?: string } = {}) =>
    http.page<AuditLogEntry>(`/admin/audit-logs${toQuery(query)}`),
  status: () => http.get<SystemStatus>("/admin/system-status"),
};

export const platformAnalyticsApi = {
  get: (query: AnalyticsQuery = {}) =>
    http.get<PlatformAnalytics>(`/analytics/platform${toQuery(query)}`),
};
