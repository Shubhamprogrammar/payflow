/**
 * Shapes of PayFlow API responses, as documented in the backend's
 * docs/api-specification.md. Kept in sync with the API contract by hand.
 */

export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "SERVICE_UNAVAILABLE";

export interface ApiSuccess<TData> {
  readonly success: true;
  readonly data: TData;
  readonly meta?: unknown;
}

export interface ApiErrorBody {
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly requestId: string;
  readonly details?: readonly { readonly path: string; readonly message: string }[];
}

export interface ApiFailure {
  readonly success: false;
  readonly error: ApiErrorBody;
}

export type ApiResponse<TData> = ApiSuccess<TData> | ApiFailure;

export interface DependencyHealth {
  readonly status: "up" | "down";
  readonly latencyMs: number;
  // no longer sent by the api (phase 10: the reason is logged, not shown publicly)
  readonly error?: string;
}

export interface ReadinessReport {
  readonly status: "ready" | "not_ready";
  readonly checks: Readonly<Record<string, DependencyHealth>>;
  readonly timestamp: string;
}

// ---------- auth, users, sellers (Phase 2) ----------

export type UserRole = "CUSTOMER" | "SELLER" | "ADMIN" | "SUPER_ADMIN";
export type UserStatus = "ACTIVE" | "SUSPENDED";
export type SellerStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
export type SellerBusinessType = "INDIVIDUAL" | "PARTNERSHIP" | "COMPANY";

export interface User {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
  readonly status: UserStatus;
  readonly emailVerified: boolean;
  readonly createdAt: string;
}

// register, login, refresh and change-password. the refresh token is only in
// the httpOnly cookie, never in this body. keep accessToken in memory.
export interface AuthSession {
  readonly user: User;
  readonly accessToken: string;
  readonly accessTokenExpiresIn: number;
}

export interface Seller {
  readonly id: string;
  readonly userId: string;
  readonly businessName: string;
  readonly businessType: SellerBusinessType;
  readonly phone: string;
  readonly country: string;
  readonly description: string | null;
  readonly status: SellerStatus;
  readonly rejectionReason: string | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
}

export interface PaginationMeta {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
}

export interface AuditLogEntry {
  readonly id: string;
  readonly actorId: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly ip: string | null;
  readonly requestId: string | null;
  readonly createdAt: string;
}

// ---------- marketplace (Phase 3) ----------
// money is always integer paise. never compute a price to charge in the
// browser: the cart endpoints return the server's totals.

export type StoreStatus = "ACTIVE" | "INACTIVE" | "SUSPENDED";
export type ProductType = "PHYSICAL" | "DIGITAL" | "SERVICE";
export type ProductStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED" | "BLOCKED";
export type ServiceLocation = "ONLINE" | "IN_PERSON";
export type CartIssue = "UNAVAILABLE" | "INSUFFICIENT_STOCK" | "SLOT_UNAVAILABLE";

export interface PublicStore {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly description: string | null;
  readonly logoUrl: string | null;
  readonly supportEmail: string;
  readonly city: string;
  readonly country: string;
  readonly createdAt: string;
}

// what the owner and admins see
export interface Store extends PublicStore {
  readonly sellerId: string;
  readonly status: StoreStatus;
  readonly suspendedReason: string | null;
  readonly address: {
    readonly line1: string;
    readonly line2: string | null;
    readonly city: string;
    readonly state: string;
    readonly postalCode: string;
    readonly country: string;
  };
  readonly updatedAt: string;
}

export interface ProductImage {
  // pass as ?imageId= to delete the image
  readonly id: string;
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

export interface VariantOption {
  readonly name: string;
  readonly value: string;
}

export interface ServiceDetails {
  readonly pricePaise: number;
  readonly compareAtPricePaise: number | null;
  readonly location: ServiceLocation;
  readonly timezone: string;
  // day: 0 = Sunday. start/end: "HH:MM" in the service's time zone
  readonly weekly: readonly {
    readonly day: number;
    readonly start: string;
    readonly end: string;
  }[];
  readonly durationMinutes: number;
  readonly bufferMinutes: number;
  readonly capacity: number;
  readonly bookingWindowDays: number;
  readonly minNoticeMinutes: number;
  readonly blockedDates: readonly string[];
}

interface ProductBase {
  readonly id: string;
  readonly storeId: string;
  readonly type: ProductType;
  readonly title: string;
  readonly slug: string;
  readonly description: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly images: readonly ProductImage[];
  readonly currency: string;
  // the lowest price (cheapest variant for physical products)
  readonly pricePaise: number;
  // gst included in the price, in basis points (1800 = 18%)
  readonly taxRateBps: number;
  readonly createdAt: string;
  readonly service: ServiceDetails | null;
}

export interface Product extends ProductBase {
  readonly physical: {
    readonly variants: readonly {
      readonly sku: string;
      readonly title: string;
      readonly options: readonly VariantOption[];
      readonly pricePaise: number;
      readonly compareAtPricePaise: number | null;
      readonly available: number;
    }[];
    readonly shipping: { readonly processingDays: number; readonly chargePaise: number };
  } | null;
  readonly digital: {
    readonly pricePaise: number;
    readonly compareAtPricePaise: number | null;
    readonly fileName: string | null;
    readonly fileType: string | null;
    readonly fileBytes: number | null;
    readonly downloadLimit: number | null;
    readonly accessDays: number | null;
  } | null;
}

// the seller's own view (GET /products/mine, every seller write)
export interface OwnerProduct extends ProductBase {
  readonly status: ProductStatus;
  readonly blockedReason: string | null;
  readonly publishedAt: string | null;
  readonly storeVisible: boolean;
  readonly physical: {
    readonly variants: readonly {
      readonly sku: string;
      readonly title: string;
      readonly options: readonly VariantOption[];
      readonly pricePaise: number;
      readonly compareAtPricePaise: number | null;
      readonly onHand: number;
      readonly reserved: number;
      readonly available: number;
      readonly weightGrams: number | null;
    }[];
    readonly shipping: {
      readonly weightGrams: number | null;
      readonly lengthCm: number | null;
      readonly widthCm: number | null;
      readonly heightCm: number | null;
      readonly processingDays: number;
      readonly chargePaise: number;
    };
  } | null;
  readonly digital: {
    readonly pricePaise: number;
    readonly compareAtPricePaise: number | null;
    readonly file: {
      readonly fileName: string;
      readonly mimeType: string;
      readonly bytes: number;
      readonly sha256: string;
      readonly uploadedAt: string;
    } | null;
    readonly downloadLimit: number | null;
    readonly accessDays: number | null;
  } | null;
  readonly updatedAt: string;
}

export interface ServiceSlot {
  readonly start: string;
  readonly end: string;
  readonly capacity: number;
  readonly remaining: number;
}

export interface ServiceSlots {
  readonly timezone: string;
  readonly durationMinutes: number;
  readonly slots: readonly ServiceSlot[];
}

export interface DownloadLink {
  readonly url: string;
  readonly fileName: string;
  readonly expiresAt: string;
}

export interface CartItem {
  readonly id: string;
  readonly productId: string;
  readonly type: ProductType | null;
  readonly title: string;
  readonly storeId: string | null;
  readonly imageUrl: string | null;
  readonly sku: string | null;
  readonly variantTitle: string | null;
  readonly slotStart: string | null;
  readonly slotEnd: string | null;
  readonly quantity: number;
  readonly maxQuantity: number;
  readonly unitPricePaise: number;
  readonly lineTotalPaise: number;
  // lines with an issue are shown but not counted in subtotalPaise
  readonly issue: CartIssue | null;
}

export interface Cart {
  readonly currency: string | null;
  readonly items: readonly CartItem[];
  readonly itemCount: number;
  readonly subtotalPaise: number;
  readonly hasIssues: boolean;
}

// ---------- checkout and orders (Phase 4) ----------
// prices include gst. every amount comes from the server; show them, never
// recompute what will be charged.

export type CheckoutStatus = "PENDING_PAYMENT" | "PAID" | "EXPIRED" | "CANCELLED";
export type OrderStatus =
  "PENDING_PAYMENT" | "PAID" | "EXPIRED" | "CANCELLED" | "PARTIALLY_REFUNDED" | "REFUNDED";
export type CouponKind = "PERCENT" | "FLAT";
export type CommissionScope = "GLOBAL" | "CATEGORY" | "SELLER";

export interface ShippingAddress {
  readonly name: string;
  readonly phone: string;
  readonly line1: string;
  readonly line2: string | null;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
  readonly country: string;
}

// what a buyer sees (no commission)
export interface CustomerTotals {
  readonly itemsSubtotalPaise: number;
  readonly discountPaise: number;
  readonly shippingPaise: number;
  // already included in totalPaise
  readonly taxPaise: number;
  readonly totalPaise: number;
}

export interface SellerTotals extends CustomerTotals {
  readonly commissionPaise: number;
  // total - gst - commission (the platform holds the gst)
  readonly sellerNetPaise: number;
}

export interface CheckoutLine {
  readonly productId: string;
  readonly type: ProductType;
  readonly title: string;
  readonly sku: string | null;
  readonly variantTitle: string | null;
  readonly slotStart: string | null;
  readonly slotEnd: string | null;
  readonly quantity: number;
  readonly unitPricePaise: number;
  readonly discountPaise: number;
  readonly lineTotalPaise: number;
  readonly taxRateBps: number;
  readonly taxPaise: number;
  readonly shippingPaise: number;
}

// POST /checkout/preview
export interface CheckoutPreview {
  readonly currency: string;
  readonly requiresShippingAddress: boolean;
  readonly orders: readonly {
    readonly storeId: string;
    readonly storeName: string;
    readonly coupon: { readonly code: string; readonly discountPaise: number } | null;
    readonly items: readonly CheckoutLine[];
    readonly totals: CustomerTotals;
  }[];
  readonly totals: CustomerTotals;
}

export interface CustomerOrder {
  readonly id: string;
  readonly orderNumber: string;
  readonly checkoutId: string;
  readonly storeId: string;
  readonly storeName: string;
  readonly status: OrderStatus;
  readonly currency: string;
  readonly items: readonly (CheckoutLine & { readonly id: string })[];
  readonly coupon: { readonly code: string; readonly discountPaise: number } | null;
  readonly shippingAddress: ShippingAddress | null;
  readonly totals: CustomerTotals;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly paidAt: string | null;
  // refunds: done, and asked for but not finished yet
  readonly refundedPaise: number;
  readonly refundPendingPaise: number;
  readonly refundedAt: string | null;
}

// GET /orders/selling and the admin order endpoints
export interface SellerOrder extends Omit<CustomerOrder, "items" | "totals"> {
  readonly sellerId: string;
  readonly customerId: string;
  readonly items: readonly (CheckoutLine & {
    readonly id: string;
    readonly taxablePaise: number;
    readonly commissionBps: number;
    readonly commissionPaise: number;
  })[];
  readonly totals: SellerTotals;
}

export interface Checkout {
  readonly id: string;
  readonly status: CheckoutStatus;
  readonly currency: string;
  readonly couponCodes: readonly string[];
  readonly totals: CustomerTotals;
  // stock and slots are held until then
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly paymentId: string | null;
  readonly paidAt: string | null;
  readonly orders: readonly CustomerOrder[];
}

export interface Coupon {
  readonly id: string;
  readonly storeId: string;
  readonly code: string;
  readonly kind: CouponKind;
  readonly percentBps: number | null;
  readonly maxDiscountPaise: number | null;
  readonly amountPaise: number | null;
  readonly currency: string;
  readonly minOrderPaise: number;
  readonly startsAt: string;
  readonly expiresAt: string | null;
  readonly usageLimit: number | null;
  readonly used: number;
  readonly active: boolean;
  readonly createdAt: string;
}

export interface CommissionRule {
  readonly id: string;
  readonly scope: CommissionScope;
  readonly category: string | null;
  readonly sellerId: string | null;
  readonly rateBps: number;
  readonly active: boolean;
  readonly note: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// ---------- payments (phases 5 and 6) ----------

export type PaymentProviderName = "RAZORPAY" | "STRIPE";
export type PaymentMethod = "CARD" | "UPI" | "NETBANKING" | "WALLET";

export type PaymentStatus =
  | "CREATED"
  | "PENDING"
  | "AUTHORIZED"
  | "CAPTURED"
  | "FAILED"
  | "CANCELLED"
  | "PARTIALLY_REFUNDED"
  | "REFUNDED";

export interface Payment {
  readonly id: string;
  readonly checkoutId: string;
  readonly provider: PaymentProviderName;
  readonly status: PaymentStatus;
  readonly amountPaise: number;
  readonly currency: string;
  readonly providerOrderId: string | null;
  readonly method: string | null;
  readonly lastError: { readonly code: string | null; readonly description: string | null } | null;
  readonly authorizedAt: string | null;
  readonly capturedAt: string | null;
  readonly failedAt: string | null;
  readonly cancelledAt: string | null;
  readonly refundedPaise: number;
  readonly refundedAt: string | null;
  readonly createdAt: string;
}

// POST /payments and POST /payments/mine/:id/switch-provider
// (both need an Idempotency-Key header; reuse the same key when retrying)
export interface StartPaymentRequest {
  readonly checkoutId: string;
  readonly method?: PaymentMethod;
  // ISO alpha-2; defaults to the shipping country
  readonly country?: string;
}
export type SwitchProviderRequest = Omit<StartPaymentRequest, "checkoutId">;

// RAZORPAY: open Razorpay Checkout with key, order_id = orderId, amount = amountPaise,
//           currency, timeout = timeoutSeconds.
// STRIPE:   Stripe.js with key (publishable) and clientSecret (confirm the PaymentIntent).
export interface StartPaymentResponse {
  readonly payment: Payment;
  readonly providerCheckout: {
    readonly provider: PaymentProviderName;
    readonly key: string;
    readonly orderId: string;
    // stripe only; never store it
    readonly clientSecret: string | null;
    readonly amountPaise: number;
    readonly currency: string;
    readonly timeoutSeconds: number;
  };
}

// POST /payments/mine/:id/verify
// razorpay: razorpay_order_id, razorpay_payment_id, razorpay_signature
// stripe:   only the PaymentIntent id (the server asks stripe what happened)
export type VerifyPaymentRequest =
  | {
      readonly providerOrderId: string;
      readonly providerPaymentId: string;
      readonly signature: string;
    }
  | { readonly providerOrderId: string };

export type PaymentAttemptStatus = "CREATED" | "AUTHORIZED" | "CAPTURED" | "FAILED" | "REFUNDED";

// GET /payments/:id (admin)
export interface AdminPayment extends Payment {
  readonly userId: string;
  readonly capturedProviderPaymentId: string | null;
  readonly lastReconciledAt: string | null;
  readonly providerOrders: readonly {
    readonly provider: PaymentProviderName;
    readonly orderId: string;
    readonly status: "OPEN" | "ABANDONED";
    readonly createdAt: string;
    readonly abandonedAt: string | null;
  }[];
  readonly attempts: readonly {
    readonly id: string;
    readonly provider: PaymentProviderName;
    readonly providerPaymentId: string;
    readonly providerOrderId: string | null;
    readonly status: PaymentAttemptStatus;
    readonly amountPaise: number;
    readonly currency: string;
    readonly method: string | null;
    readonly errorCode: string | null;
    readonly errorDescription: string | null;
    readonly notCapturedReason: string | null;
    readonly refundRequired: boolean;
    readonly lastSyncedAt: string;
    readonly createdAt: string;
  }[];
}

// GET /payment-providers (admin)
export interface PaymentProviderConfig {
  readonly provider: PaymentProviderName;
  readonly configured: boolean;
  readonly mode: "TEST" | "LIVE" | null;
  readonly enabled: boolean;
  readonly priority: number;
  readonly currencies: readonly string[];
  readonly countries: readonly string[];
  readonly methods: readonly PaymentMethod[];
  readonly capabilities: {
    readonly currencies: readonly string[];
    readonly methods: readonly PaymentMethod[];
    readonly cancelOrder: boolean;
    readonly clientSecret: boolean;
  };
  readonly health: {
    readonly status: "HEALTHY" | "DEGRADED" | "DOWN";
    readonly consecutiveFailures: number;
    readonly lastFailureAt: string | null;
    readonly lastSuccessAt: string | null;
    readonly lastError: string | null;
    readonly openedUntil: string | null;
  };
  readonly updatedAt: string;
}

// GET /payment-providers/routing-preview
export interface RoutingPreview {
  readonly chosen: PaymentProviderName | null;
  readonly eligible: readonly PaymentProviderName[];
  readonly skipped: readonly {
    readonly name: PaymentProviderName;
    readonly reason:
      "NOT_CONFIGURED" | "DISABLED" | "EXCLUDED" | "CURRENCY" | "COUNTRY" | "METHOD" | "UNHEALTHY";
  }[];
}

// GET /orders/mine/:id/items/:itemId/download
export interface DownloadLink {
  readonly url: string;
  readonly fileName: string;
  readonly expiresAt: string;
  readonly downloadsUsed: number;
  readonly downloadLimit: number | null;
}

// ---------- refunds and webhooks (phase 7) ----------

export type RefundStatus =
  "REQUESTED" | "APPROVED" | "REJECTED" | "CANCELLED" | "PROCESSING" | "SUCCEEDED" | "FAILED";

export type RefundReason =
  | "CHANGED_MIND"
  | "DAMAGED_OR_DEFECTIVE"
  | "NOT_AS_DESCRIBED"
  | "NOT_RECEIVED"
  | "SERVICE_ISSUE"
  | "DUPLICATE_PAYMENT"
  | "OTHER"
  | "PAYMENT_RECOVERY"
  | "BOOKING_CANCELLED";

// POST /refunds and POST /refunds/issue (both need an Idempotency-Key header)
export interface RefundRequest {
  readonly orderId: string;
  // leave out to refund everything that is left on the order
  readonly amountPaise?: number;
  readonly reason: Exclude<RefundReason, "PAYMENT_RECOVERY" | "BOOKING_CANCELLED">;
  readonly note?: string;
}

export interface Refund {
  readonly id: string;
  readonly kind: "ORDER" | "RECOVERY";
  readonly orderId: string | null;
  readonly paymentId: string;
  readonly checkoutId: string;
  readonly storeId: string | null;
  readonly amountPaise: number;
  readonly currency: string;
  readonly reason: RefundReason;
  readonly note: string | null;
  readonly status: RefundStatus;
  readonly decisionNote: string | null;
  readonly decidedAt: string | null;
  readonly succeededAt: string | null;
  readonly failedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// GET /refunds/selling, POST /refunds/:id/approve|reject (seller)
export interface SellerRefund extends Refund {
  readonly customerId: string;
  readonly commissionReversalPaise: number | null;
  readonly taxReversalPaise: number | null;
  readonly sellerAdjustmentPaise: number | null;
}

// admin refund endpoints
export interface AdminRefund extends SellerRefund {
  readonly sellerId: string | null;
  readonly attemptId: string | null;
  readonly provider: PaymentProviderName;
  readonly providerPaymentId: string;
  readonly providerRefundId: string | null;
  readonly providerStatus: "PENDING" | "PROCESSED" | "FAILED" | null;
  readonly requestedBy: string | null;
  readonly decidedBy: string | null;
  readonly submitAttempts: number;
  readonly lastSubmittedAt: string | null;
  readonly lastSyncedAt: string | null;
  readonly lastError: { readonly code: string | null; readonly description: string | null } | null;
}

// GET /webhook-events (admin)
export interface WebhookEvent {
  readonly id: string;
  readonly provider: PaymentProviderName;
  readonly eventId: string;
  readonly type: string;
  readonly object: "PAYMENT" | "REFUND" | "OTHER";
  readonly providerOrderId: string | null;
  readonly providerPaymentId: string | null;
  readonly providerRefundId: string | null;
  readonly status: "RECEIVED" | "PROCESSED" | "IGNORED" | "DEAD";
  readonly duplicates: number;
  readonly attempts: number;
  readonly replays: number;
  readonly lastError: string | null;
  readonly result: string | null;
  readonly occurredAt: string;
  readonly receivedAt: string;
  readonly processedAt: string | null;
}

// ---------- ledger (phase 8) ----------

export type LedgerAccountType = "ASSET" | "LIABILITY" | "REVENUE" | "EXPENSE";
export type LedgerAccountCode =
  | "PAYMENT_CLEARING"
  | "GATEWAY_CLEARING"
  | "SETTLEMENT_CLEARING"
  | "SELLER_PAYABLE"
  | "REFUND_LIABILITY"
  | "TAX_LIABILITY"
  | "COMMISSION_REVENUE"
  | "GATEWAY_FEES"
  | "PLATFORM_ADJUSTMENTS";
export type JournalKind =
  | "CAPTURE"
  | "GATEWAY_FEE"
  | "ORDER_REFUND"
  | "LATE_PAYMENT"
  | "RECOVERY_REFUND"
  | "ADJUSTMENT"
  | "REVERSAL"
  | "PAYOUT_INITIATED"
  | "PAYOUT_PROCESSED"
  | "PAYOUT_FAILED"
  | "PAYOUT_REVERSED";

// GET /ledger/accounts (admin)
export interface LedgerAccount {
  readonly id: string;
  readonly code: LedgerAccountCode;
  readonly type: LedgerAccountType;
  readonly name: string;
  readonly currency: string;
  readonly sellerId: string | null;
  readonly debitsPaise: number;
  readonly creditsPaise: number;
  // on the account's normal side (assets and expenses: debits - credits)
  readonly balancePaise: number;
  readonly entryCount: number;
}

// GET /ledger/entries (admin), GET /earnings/entries (seller, own only)
export interface LedgerEntry {
  readonly id: string;
  readonly journalId: string;
  readonly accountId: string;
  readonly accountCode: LedgerAccountCode;
  readonly accountType: LedgerAccountType;
  readonly kind: JournalKind;
  readonly currency: string;
  readonly side: "DEBIT" | "CREDIT";
  readonly amountPaise: number;
  readonly sellerId: string | null;
  readonly orderId: string | null;
  readonly postedAt: string;
}

// GET /ledger/journals, /ledger/journals/:id (admin); POST adjustments and reversals
export interface LedgerJournal {
  readonly id: string;
  readonly key: string;
  readonly kind: JournalKind;
  readonly currency: string;
  readonly totalPaise: number;
  readonly description: string;
  readonly sourceType: string;
  readonly sourceId: string;
  readonly eventId: string | null;
  readonly reversalOf: string | null;
  readonly postedBy: string | null;
  readonly reason: string | null;
  readonly postedAt: string;
  readonly lines: readonly LedgerEntry[];
  // only on GET /ledger/journals/:id
  readonly reversedBy?: string | null;
}

// GET /ledger/trial-balance?currency= (admin)
export interface TrialBalance {
  readonly currency: string;
  readonly asOf: string | null;
  readonly accounts: readonly {
    readonly code: LedgerAccountCode;
    readonly type: LedgerAccountType;
    readonly name: string;
    readonly debitsPaise: number;
    readonly creditsPaise: number;
    readonly balancePaise: number;
  }[];
  readonly totalDebitsPaise: number;
  readonly totalCreditsPaise: number;
  readonly balanced: boolean;
}

// GET /earnings (seller): one row per currency
export interface SellerEarnings {
  readonly currency: string;
  readonly grossSalesPaise: number;
  readonly refundedToCustomersPaise: number;
  readonly commissionPaise: number;
  readonly taxHeldPaise: number;
  readonly adjustmentsPaise: number;
  // what the platform owes the seller now
  readonly balancePaise: number;
  readonly lastPostedAt: string | null;
  // where the balance stands for payout (phase 9)
  readonly pendingPaise: number;
  readonly availablePaise: number;
  readonly heldPaise: number;
  readonly inTransitPaise: number;
  readonly deficitPaise: number;
  readonly paidOutPaise: number;
}

// ---------- settlements and reconciliation (phase 9) ----------

export type PayoutRail = "SIMULATOR" | "RAZORPAY_ROUTE";
export type TransferStatus =
  "CALCULATED" | "INITIATED" | "PROCESSED" | "SETTLED" | "FAILED" | "REVERSED";
export type SettlementStatus = "PROCESSING" | "COMPLETED" | "COMPLETED_WITH_FAILURES";
export type PayoutSkipReason =
  | "SELLER_NOT_APPROVED"
  | "ON_HOLD"
  | "PAYOUT_IN_PROGRESS"
  | "NO_PAYOUT_ACCOUNT"
  | "RAIL_UNAVAILABLE"
  | "NOTHING_AVAILABLE"
  | "BELOW_MINIMUM";

export interface Transfer {
  readonly id: string;
  readonly settlementId: string;
  readonly sellerId: string;
  readonly currency: string;
  readonly amountPaise: number;
  readonly rail: PayoutRail;
  readonly accountId: string | null;
  readonly status: TransferStatus;
  readonly providerTransferId: string | null;
  readonly providerStatus: string | null;
  readonly submitAttempts: number;
  readonly lastError: { readonly code: string | null; readonly description: string | null } | null;
  readonly initiatedAt: string | null;
  readonly processedAt: string | null;
  readonly settledAt: string | null;
  readonly failedAt: string | null;
  readonly reversedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PayoutSkip {
  readonly sellerId: string;
  readonly currency: string;
  readonly reason: PayoutSkipReason;
  readonly availablePaise: number;
}

export interface Settlement {
  readonly id: string;
  readonly key: string;
  readonly trigger: "SCHEDULED" | "MANUAL";
  readonly createdBy: string | null;
  readonly status: SettlementStatus;
  readonly minPayoutPaise: number;
  readonly holdDays: number;
  readonly cutoffAt: string;
  readonly totals: readonly {
    readonly currency: string;
    readonly amountPaise: number;
    readonly transfers: number;
  }[];
  readonly skipped: readonly PayoutSkip[];
  readonly counts: Partial<Record<TransferStatus, number>>;
  readonly completedAt: string | null;
  readonly createdAt: string;
}

// GET /settlements/:id and POST /settlements
export interface SettlementWithTransfers extends Settlement {
  readonly transfers: readonly Transfer[];
}

export interface SettlementPreview {
  readonly cutoffAt: string;
  readonly transfers: readonly {
    readonly sellerId: string;
    readonly currency: string;
    readonly amountPaise: number;
    readonly rail: PayoutRail;
    readonly accountId: string | null;
  }[];
  readonly skipped: readonly PayoutSkip[];
}

export interface SellerPayouts {
  readonly sellerId: string;
  readonly routeAccountId: string | null;
  readonly payoutHold: { readonly reason: string; readonly by: string; readonly at: string } | null;
  readonly earnings: readonly {
    readonly currency: string;
    readonly balancePaise: number;
    readonly pendingPaise: number;
    readonly inTransitPaise: number;
    readonly heldPaise: number;
    readonly availablePaise: number;
    readonly deficitPaise: number;
    readonly paidOutPaise: number;
  }[];
}

export type ReconciliationKind = "PAYMENT" | "REFUND" | "TRANSFER" | "SETTLEMENT";
export type ReconciliationIssue =
  | "MISSING_INTERNAL"
  | "MISSING_PROVIDER"
  | "DUPLICATE"
  | "AMOUNT_MISMATCH"
  | "STATUS_MISMATCH"
  | "DELAYED"
  | "UNMATCHED_REFUND"
  | "UNMATCHED_TRANSFER"
  | "FEE_MISMATCH"
  | "MISSING_JOURNAL";
export type RecordState = "DONE" | "PENDING" | "FAILED";

export interface ReconciliationRun {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly trigger: "SCHEDULED" | "MANUAL";
  readonly triggeredBy: string | null;
  readonly status: "RUNNING" | "COMPLETED" | "FAILED";
  readonly checked: Partial<Record<ReconciliationKind, number>>;
  readonly issues: Partial<Record<ReconciliationIssue, number>>;
  // what could not be checked (a provider down): the run is partial
  readonly errors: readonly string[];
  readonly startedAt: string;
  readonly finishedAt: string | null;
}

export interface ReconciliationItem {
  readonly id: string;
  readonly runId: string;
  readonly kind: ReconciliationKind;
  readonly issue: ReconciliationIssue;
  readonly provider: string;
  readonly internalId: string | null;
  readonly providerId: string | null;
  readonly internalAmountPaise: number | null;
  readonly providerAmountPaise: number | null;
  readonly internalState: RecordState | null;
  readonly providerState: RecordState | null;
  readonly currency: string | null;
  readonly providerFeePaise: number | null;
  readonly detail: string;
  readonly status: "OPEN" | "RESOLVED" | "IGNORED";
  readonly reprocessedAt: string | null;
  readonly reprocessResult: string | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: string | null;
  readonly note: string | null;
  readonly createdAt: string;
}

// ---------- operations (phase 10) ----------

// GET /admin/system-status (system:monitor)
export interface SystemStatus {
  readonly status: "ok" | "warn";
  readonly checkedAt: string;
  readonly checks: readonly {
    readonly name: string;
    readonly status: "ok" | "warn";
    readonly value: number;
    readonly detail: string;
  }[];
  readonly queues: readonly {
    readonly name: string;
    readonly waiting: number;
    readonly active: number;
    readonly delayed: number;
    readonly failed: number;
  }[];
  readonly lastReconciliation: {
    readonly id: string;
    readonly from: string;
    readonly to: string;
    readonly finishedAt: string | null;
  } | null;
}

// ---------- bookings ----------

export type BookingStatus =
  "HELD" | "CONFIRMED" | "RELEASED" | "CANCELLED" | "COMPLETED" | "NO_SHOW";
export type BookingActor = "CUSTOMER" | "SELLER" | "ADMIN" | "SYSTEM";

export interface Booking {
  readonly id: string;
  readonly orderId: string;
  readonly productId: string;
  readonly productTitle: string | null;
  readonly storeId: string;
  readonly sellerId: string;
  readonly customerId: string;
  readonly slotStart: string;
  readonly slotEnd: string;
  readonly status: BookingStatus;
  readonly rescheduleCount: number;
  readonly history: readonly {
    readonly fromStart: string;
    readonly toStart: string;
    readonly by: BookingActor;
    readonly at: string;
  }[];
  readonly confirmedAt: string | null;
  readonly cancelledAt: string | null;
  readonly cancelledBy: BookingActor | null;
  readonly cancelReason: string | null;
  // the refund made for the cancelled line, if any
  readonly refundId: string | null;
  readonly completedAt: string | null;
  readonly completedBy: BookingActor | null;
  readonly noShowAt: string | null;
  readonly createdAt: string;
}

// ---------- notifications ----------

export type NotificationType =
  | "ORDER_PAID"
  | "NEW_ORDER"
  | "REFUND_REQUESTED"
  | "REFUND_APPROVED"
  | "REFUND_SUCCEEDED"
  | "BOOKING_CANCELLED"
  | "BOOKING_RESCHEDULED"
  | "PAYOUT_PROCESSED"
  | "PAYOUT_FAILED"
  | "SELLER_APPROVED"
  | "SELLER_REJECTED";

export interface AppNotification {
  readonly id: string;
  readonly type: NotificationType;
  readonly title: string;
  readonly body: string;
  // a path in this app
  readonly link: string | null;
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface NotificationPreferences {
  readonly notifyByEmail: boolean;
}

// ---------- analytics ----------

export interface AnalyticsSummary {
  readonly orders: number;
  readonly grossSalesPaise: number;
  readonly refunds: number;
  readonly refundedPaise: number;
  readonly netSalesPaise: number;
  readonly commissionPaise: number;
  readonly taxPaise: number;
  readonly sellerEarningsPaise: number;
  readonly averageOrderPaise: number;
  readonly refundRateBps: number;
}

export interface AnalyticsPeriod {
  // start of the day / week (monday) / month, YYYY-MM-DD in the report's time zone
  readonly period: string;
  readonly orders: number;
  readonly grossSalesPaise: number;
  readonly refundedPaise: number;
  readonly commissionPaise: number;
  readonly netSalesPaise: number;
}

export interface BookingStats {
  readonly upcoming: number;
  readonly completed: number;
  readonly cancelled: number;
  readonly noShow: number;
  readonly cancellationRateBps: number;
  readonly noShowRateBps: number;
}

export interface TopProduct {
  readonly productId: string;
  readonly title: string;
  readonly type: string;
  readonly quantity: number;
  readonly revenuePaise: number;
}

export interface AnalyticsWindow {
  readonly from: string;
  readonly to: string;
  readonly interval: "day" | "week" | "month";
  readonly currency: string;
  readonly timezone: string;
}

// GET /analytics/seller
export interface SellerAnalytics {
  readonly window: AnalyticsWindow;
  readonly summary: AnalyticsSummary;
  readonly series: readonly AnalyticsPeriod[];
  readonly topProducts: readonly TopProduct[];
  readonly bookings: BookingStats;
}

// GET /analytics/platform
export interface PlatformAnalytics extends SellerAnalytics {
  readonly payments: {
    readonly attempts: number;
    readonly captured: number;
    readonly failed: number;
    readonly successRateBps: number;
    readonly byProvider: readonly {
      readonly provider: string;
      readonly attempts: number;
      readonly captured: number;
      readonly failed: number;
      readonly capturedPaise: number;
      readonly successRateBps: number;
    }[];
    readonly byMethod: readonly { readonly method: string; readonly captured: number }[];
  };
  readonly topSellers: readonly {
    readonly sellerId: string;
    readonly storeName: string;
    readonly orders: number;
    readonly grossSalesPaise: number;
  }[];
  readonly growth: { readonly newCustomers: number; readonly newSellers: number };
  readonly payouts: { readonly processed: number; readonly processedPaise: number };
}
