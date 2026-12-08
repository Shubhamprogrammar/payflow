export const API_PREFIX = "/api/v1";

export const USER_ROLES = ["CUSTOMER", "SELLER", "ADMIN", "SUPER_ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const SELLER_STATUSES = ["PENDING", "APPROVED", "REJECTED", "SUSPENDED"] as const;
export type SellerStatus = (typeof SELLER_STATUSES)[number];

export const SELLER_BUSINESS_TYPES = ["INDIVIDUAL", "PARTNERSHIP", "COMPANY"] as const;

// everything a user can be allowed to do. routes check permissions, not roles,
// so changing what a role can do only means editing ROLE_PERMISSIONS below.
export const PERMISSIONS = [
  "users:read",
  "users:suspend",
  "users:change-role",
  "admins:manage",
  "sellers:apply",
  "sellers:read",
  "sellers:review",
  "audit-logs:read",
  // phase 3: marketplace
  "stores:manage-own",
  "products:manage-own",
  "catalog:moderate",
  "cart:use",
  // phase 4: checkout and orders
  "checkout:use",
  "orders:read-own",
  "orders:sell",
  "orders:read-all",
  "coupons:manage-own",
  "commissions:manage",
  // phase 5: payments
  "payments:read-all",
  "payments:reconcile",
  // phase 6: payment orchestration
  "payment-providers:manage",
  // phase 7: refunds and webhooks
  "refunds:request",
  // approve or reject refund requests (sellers: only on their own orders)
  "refunds:review",
  // see every refund, refund directly, retry and sync
  "refunds:manage",
  "webhooks:manage",
  // phase 8: ledger
  "ledger:read",
  // manual journals, reversals and rebuilding projections (super admin only)
  "ledger:adjust",
  "earnings:read-own",
  // phase 9: settlements and reconciliation
  "settlements:manage",
  "settlements:read-own",
  "reconciliation:manage",
  // phase 10: operations status (queues, backlogs, stuck money)
  "system:monitor",
  // bookings, notifications, analytics
  "bookings:read-own",
  // sellers: their stores' bookings (cancel, reschedule, complete, no-show)
  "bookings:manage-own",
  "bookings:manage",
  "notifications:read-own",
  "analytics:read-own",
  "analytics:read-all",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ADMIN_PERMISSIONS: Permission[] = [
  "users:read",
  "users:suspend",
  "users:change-role",
  "sellers:read",
  "sellers:review",
  "catalog:moderate",
  "orders:read-all",
  "commissions:manage",
  "payments:read-all",
  "payments:reconcile",
  "payment-providers:manage",
  "refunds:review",
  "refunds:manage",
  "webhooks:manage",
  "ledger:read",
  "settlements:manage",
  "reconciliation:manage",
  "system:monitor",
  "bookings:manage",
  "notifications:read-own",
  "analytics:read-all",
];

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  CUSTOMER: [
    "sellers:apply",
    "cart:use",
    "checkout:use",
    "orders:read-own",
    "refunds:request",
    "bookings:read-own",
    "notifications:read-own",
  ],
  // sellers can shop too (but not from their own stores, see cart.service)
  SELLER: [
    "stores:manage-own",
    "products:manage-own",
    "cart:use",
    "checkout:use",
    "orders:read-own",
    "orders:sell",
    "coupons:manage-own",
    "refunds:request",
    "refunds:review",
    "earnings:read-own",
    "settlements:read-own",
    "bookings:read-own",
    "bookings:manage-own",
    "notifications:read-own",
    "analytics:read-own",
  ],
  ADMIN: ADMIN_PERMISSIONS,
  // super admin can do everything
  SUPER_ADMIN: [...PERMISSIONS],
};

export const hasPermission = (role: UserRole, permission: Permission) =>
  ROLE_PERMISSIONS[role].includes(permission);

// roles that only a super admin may give or take away
export const PRIVILEGED_ROLES: UserRole[] = ["ADMIN", "SUPER_ADMIN"];

export const REFRESH_COOKIE_NAME = "payflow_refresh";
// the browser only sends the refresh cookie to the auth routes
export const REFRESH_COOKIE_PATH = `${API_PREFIX}/auth`;

// one-time links sent by email
export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

// ---------- marketplace (phase 3) ----------

// INACTIVE = closed by the seller, SUSPENDED = closed by an admin
export const STORE_STATUSES = ["ACTIVE", "INACTIVE", "SUSPENDED"] as const;
export type StoreStatus = (typeof STORE_STATUSES)[number];

export const PRODUCT_TYPES = ["PHYSICAL", "DIGITAL", "SERVICE"] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

// BLOCKED = taken down by an admin, only an admin can undo it
export const PRODUCT_STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED", "BLOCKED"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

// a fixed list is enough for now, a categories collection can come later
export const PRODUCT_CATEGORIES = [
  "electronics",
  "fashion",
  "home",
  "books",
  "beauty",
  "sports",
  "toys",
  "grocery",
  "health",
  "art",
  "music",
  "software",
  "courses",
  "templates",
  "consulting",
  "fitness",
  "repairs",
  "other",
] as const;

export const SERVICE_LOCATIONS = ["ONLINE", "IN_PERSON"] as const;

export const MARKETPLACE_LIMITS = {
  STORES_PER_SELLER: 5,
  VARIANTS_PER_PRODUCT: 50,
  IMAGES_PER_PRODUCT: 8,
  CART_LINES: 50,
  CART_QUANTITY_PER_LINE: 10,
  // biggest range for GET /products/:id/slots
  SLOT_QUERY_DAYS: 31,
};

// gst is part of the listed price (prices are tax-inclusive, like an indian mrp).
// sellers pick the rate for their product; 4000 bps = 40% is the highest slab.
export const MAX_TAX_RATE_BPS = 4_000;

// ---------- checkout and orders (phase 4) ----------

export const CHECKOUT_STATUSES = ["PENDING_PAYMENT", "PAID", "EXPIRED", "CANCELLED"] as const;
export type CheckoutStatus = (typeof CHECKOUT_STATUSES)[number];

// fulfilment statuses (shipped, delivered...) come later
export const ORDER_STATUSES = [
  "PENDING_PAYMENT",
  "PAID",
  "EXPIRED",
  "CANCELLED",
  // phase 7: some or all of the money went back to the customer
  "PARTIALLY_REFUNDED",
  "REFUNDED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const HOLD_STATUSES = ["HELD", "CONFIRMED", "RELEASED"] as const;
export type HoldStatus = (typeof HOLD_STATUSES)[number];

// a booking: HELD during checkout, CONFIRMED once paid (or RELEASED if not),
// then CANCELLED (place given back, refunded), COMPLETED or NO_SHOW
export const BOOKING_STATUSES = [
  "HELD",
  "CONFIRMED",
  "RELEASED",
  "CANCELLED",
  "COMPLETED",
  "NO_SHOW",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export const BOOKING_ACTORS = ["CUSTOMER", "SELLER", "ADMIN", "SYSTEM"] as const;
export type BookingActor = (typeof BOOKING_ACTORS)[number];
export const BOOKING_LIMITS = { REASON_MAX_LENGTH: 500 };

export const COUPON_KINDS = ["PERCENT", "FLAT"] as const;
export type CouponKind = (typeof COUPON_KINDS)[number];

export const COMMISSION_SCOPES = ["GLOBAL", "CATEGORY", "SELLER"] as const;
export type CommissionScope = (typeof COMMISSION_SCOPES)[number];

export const CHECKOUT_LIMITS = {
  COUPONS_PER_CHECKOUT: 5,
  // highest commission an admin can set (50%)
  MAX_COMMISSION_BPS: 5_000,
};

// ---------- payments (phase 5) ----------

export const PAYMENT_PROVIDERS = ["RAZORPAY", "STRIPE"] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

// one payment per checkout. allowed moves are in utils/payment-state.ts
export const PAYMENT_STATUSES = [
  "CREATED",
  "PENDING",
  "AUTHORIZED",
  "CAPTURED",
  "FAILED",
  "CANCELLED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

// one try by the customer at the provider (a card, a upi request...), as the
// provider reports it
export const PAYMENT_ATTEMPT_STATUSES = [
  "CREATED",
  "AUTHORIZED",
  "CAPTURED",
  "FAILED",
  "REFUNDED",
] as const;
export type PaymentAttemptStatus = (typeof PAYMENT_ATTEMPT_STATUSES)[number];

// what the customer wants to pay with (used to pick a provider)
export const PAYMENT_METHODS = ["CARD", "UPI", "NETBANKING", "WALLET"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

// a payment can move to another provider; the old provider order is then ABANDONED
// and anything paid on it is never captured
export const PROVIDER_ORDER_STATUSES = ["OPEN", "ABANDONED"] as const;

export const PAYMENT_LIMITS = {
  // razorpay's smallest payment is 1.00
  MIN_AMOUNT_PAISE: 100,
  // don't open the payment window if the checkout is about to expire
  MIN_SECONDS_LEFT: 60,
  // a second "start payment" waits this long before creating a provider order again
  ORDER_CLAIM_MS: 30_000,
};

// ---------- refunds and webhooks (phase 7) ----------

// ORDER: part or all of one order, asked by the customer or issued by an admin.
// RECOVERY: money captured that we could not honour (checkout closed, order abandoned)
export const REFUND_KINDS = ["ORDER", "RECOVERY"] as const;
export type RefundKind = (typeof REFUND_KINDS)[number];

// REQUESTED -> APPROVED -> PROCESSING -> SUCCEEDED | FAILED, or REJECTED / CANCELLED
// before approval. a FAILED refund can be retried (back to APPROVED) by an admin.
export const REFUND_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
  "PROCESSING",
  "SUCCEEDED",
  "FAILED",
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const REFUND_REASONS = [
  "CHANGED_MIND",
  "DAMAGED_OR_DEFECTIVE",
  "NOT_AS_DESCRIBED",
  "NOT_RECEIVED",
  "SERVICE_ISSUE",
  "DUPLICATE_PAYMENT",
  "OTHER",
  // only set by the system: RECOVERY refunds, and the refund of a cancelled booking
  "PAYMENT_RECOVERY",
  "BOOKING_CANCELLED",
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export const REFUND_LIMITS = {
  // razorpay's smallest refund is 1.00
  MIN_AMOUNT_PAISE: 100,
  NOTE_MAX_LENGTH: 500,
  // a refund waiting on the provider is checked again after this long. also the
  // wait before re-sending one that got no answer: longer than any provider
  // timeout (PAYMENT_PROVIDER_TIMEOUT_MS <= 60 s), so a slow send is never doubled
  RECHECK_AFTER_MS: 120_000,
  // automatic re-sends after "no answer" before it needs an admin
  MAX_AUTO_SUBMITS: 5,
};

// RECEIVED (waiting or retrying) -> PROCESSED | IGNORED, or DEAD after every retry failed
export const WEBHOOK_EVENT_STATUSES = ["RECEIVED", "PROCESSED", "IGNORED", "DEAD"] as const;
export type WebhookEventStatus = (typeof WEBHOOK_EVENT_STATUSES)[number];

// ---------- ledger (phase 8) ----------

export const LEDGER_ACCOUNT_TYPES = ["ASSET", "LIABILITY", "REVENUE", "EXPENSE"] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];

// the chart of accounts. one account per code and currency; SELLER_PAYABLE has
// one per seller too.
export const LEDGER_ACCOUNTS = {
  // captured money the provider holds for us, not yet settled to our bank
  PAYMENT_CLEARING: { type: "ASSET", name: "Payment clearing", perSeller: false },
  // settled by the gateway, on the way to our bank (phase 9)
  GATEWAY_CLEARING: { type: "ASSET", name: "Gateway clearing", perSeller: false },
  // paid out to a seller, waiting for the bank to confirm (phase 9)
  SETTLEMENT_CLEARING: { type: "ASSET", name: "Settlement clearing", perSeller: false },
  // what we owe each seller
  SELLER_PAYABLE: { type: "LIABILITY", name: "Seller payable", perSeller: true },
  // money captured that we could not honour and must give back
  REFUND_LIABILITY: { type: "LIABILITY", name: "Refund liabilities", perSeller: false },
  // gst collected (prices include it), owed to the government
  TAX_LIABILITY: { type: "LIABILITY", name: "Tax liabilities", perSeller: false },
  COMMISSION_REVENUE: { type: "REVENUE", name: "Platform commission revenue", perSeller: false },
  GATEWAY_FEES: { type: "EXPENSE", name: "Gateway fees", perSeller: false },
  // goodwill credits and corrections posted by a super admin
  PLATFORM_ADJUSTMENTS: { type: "EXPENSE", name: "Platform adjustments", perSeller: false },
} as const satisfies Record<string, { type: LedgerAccountType; name: string; perSeller: boolean }>;
export type LedgerAccountCode = keyof typeof LEDGER_ACCOUNTS;
export const LEDGER_ACCOUNT_CODES = Object.keys(LEDGER_ACCOUNTS) as [
  LedgerAccountCode,
  ...LedgerAccountCode[],
];

export const LEDGER_SIDES = ["DEBIT", "CREDIT"] as const;
export type LedgerSide = (typeof LEDGER_SIDES)[number];

// what a journal records. the source (payment, refund...) + kind make its key,
// so the same thing is never posted twice
export const JOURNAL_KINDS = [
  "CAPTURE",
  "GATEWAY_FEE",
  "ORDER_REFUND",
  "LATE_PAYMENT",
  "RECOVERY_REFUND",
  "ADJUSTMENT",
  "REVERSAL",
  // phase 9: paying sellers out
  "PAYOUT_INITIATED",
  "PAYOUT_PROCESSED",
  "PAYOUT_FAILED",
  "PAYOUT_REVERSED",
] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

export const LEDGER_LIMITS = {
  LINES_PER_JOURNAL: 50,
  REASON_MAX_LENGTH: 500,
  // outbox events handled per publisher run
  OUTBOX_BATCH: 100,
};

// ---------- settlements and reconciliation (phase 9) ----------

// how money reaches a seller: our own simulator, or razorpay route transfers
export const PAYOUT_RAILS = ["SIMULATOR", "RAZORPAY_ROUTE"] as const;
export type PayoutRail = (typeof PAYOUT_RAILS)[number];

// one per seller in a batch. these are four different facts and never mixed up:
// CALCULATED  we worked out what to pay (nothing sent)
// INITIATED   the transfer was sent to the rail (money committed, not yet the seller's)
// PROCESSED   the rail moved it to the seller's account (we no longer owe it)
// SETTLED     the rail confirmed it reached the seller's bank
// FAILED / REVERSED: it did not happen, or came back; we owe the seller again
export const TRANSFER_STATUSES = [
  "CALCULATED",
  "INITIATED",
  "PROCESSED",
  "SETTLED",
  "FAILED",
  "REVERSED",
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

// a batch is done when all its transfers are SETTLED, FAILED or REVERSED
export const SETTLEMENT_STATUSES = ["PROCESSING", "COMPLETED", "COMPLETED_WITH_FAILURES"] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const SETTLEMENT_LIMITS = {
  // a transfer with no final answer after this long is "delayed" in reconciliation
  // and in the integrity checks
  DELAYED_AFTER_MS: 24 * 60 * 60 * 1000,
  // the verify job checks open transfers again after this long; also the wait
  // before re-sending a transfer that got no answer (longer than any timeout)
  RECHECK_AFTER_MS: 120_000,
  MAX_AUTO_SUBMITS: 5,
  HOLD_REASON_MAX_LENGTH: 500,
};

export const RECONCILIATION_KINDS = ["PAYMENT", "REFUND", "TRANSFER", "SETTLEMENT"] as const;
export type ReconciliationKind = (typeof RECONCILIATION_KINDS)[number];

export const RECONCILIATION_ISSUES = [
  // the provider has it, we do not
  "MISSING_INTERNAL",
  // we have it, the provider does not
  "MISSING_PROVIDER",
  // the same money twice (e.g. two captured payments for one checkout)
  "DUPLICATE",
  "AMOUNT_MISMATCH",
  "STATUS_MISMATCH",
  // still not final after SETTLEMENT_LIMITS.DELAYED_AFTER_MS
  "DELAYED",
  // a refund / transfer at the provider that matches nothing of ours
  "UNMATCHED_REFUND",
  "UNMATCHED_TRANSFER",
  // the provider's fee differs from the fee in our ledger (or ours is missing)
  "FEE_MISMATCH",
  // the money moved but the ledger has no journal for it
  "MISSING_JOURNAL",
] as const;
export type ReconciliationIssue = (typeof RECONCILIATION_ISSUES)[number];

export const RECONCILIATION_RUN_STATUSES = ["RUNNING", "COMPLETED", "FAILED"] as const;
export const RECONCILIATION_ITEM_STATUSES = ["OPEN", "RESOLVED", "IGNORED"] as const;
export type ReconciliationItemStatus = (typeof RECONCILIATION_ITEM_STATUSES)[number];

export const RECONCILIATION_LIMITS = {
  // the longest window one run may cover
  MAX_WINDOW_DAYS: 31,
  // gateways settle in a few working days; later than this is "delayed"
  SETTLEMENT_DELAYED_AFTER_DAYS: 5,
  // a RUNNING run older than this died with its process
  STALE_RUN_MS: 60 * 60 * 1000,
  NOTE_MAX_LENGTH: 500,
};

// we check the real type from the file bytes, never the name or the browser's claim
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const ALLOWED_DIGITAL_FILE_TYPES = [
  "application/pdf",
  "application/zip",
  "application/epub+zip",
  "audio/mpeg",
  "video/mp4",
  "image/jpeg",
  "image/png",
];

// we store all money in paise (or cents) as whole numbers
export const SUPPORTED_CURRENCIES = ["INR", "USD"] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

// 10000 basis points = 100%, commission rates are saved in basis points
export const BASIS_POINTS_PER_UNIT = 10_000;

// biggest amount we allow (in paise), keeps the BigInt math safe
export const MAX_AMOUNT_MINOR = 10_000_000_000_000;

export type ErrorCode =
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

export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,
};

export const HEADERS = {
  REQUEST_ID: "x-request-id",
  IDEMPOTENCY_KEY: "idempotency-key",
  // a browser form on another site cannot set custom headers, so requiring this
  // on cookie-authenticated endpoints blocks CSRF
  CSRF: "x-payflow-csrf",
};

// ---------- notifications ----------

export const NOTIFICATION_TYPES = [
  "ORDER_PAID",
  "NEW_ORDER",
  "REFUND_REQUESTED",
  "REFUND_APPROVED",
  "REFUND_SUCCEEDED",
  "BOOKING_CANCELLED",
  "BOOKING_RESCHEDULED",
  "PAYOUT_PROCESSED",
  "PAYOUT_FAILED",
  "SELLER_APPROVED",
  "SELLER_REJECTED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export const EMAIL_DELIVERY_STATUSES = ["PENDING", "SENT", "FAILED", "SKIPPED"] as const;
export const NOTIFICATION_LIMITS = {
  // events older than this are not turned into notifications (a new install
  // with old outbox events would otherwise mail everyone about the past)
  EVENT_MAX_AGE_MS: 3 * 24 * 60 * 60 * 1000,
  EMAIL_MAX_ATTEMPTS: 5,
  // first retry after 1 minute, then doubling
  EMAIL_RETRY_BASE_MS: 60_000,
  // a claimed email not finished by then is free to claim again (crashed sender)
  EMAIL_LOCK_MS: 2 * 60_000,
};

// ---------- analytics ----------

export const ANALYTICS_INTERVALS = ["day", "week", "month"] as const;
export type AnalyticsInterval = (typeof ANALYTICS_INTERVALS)[number];
export const ANALYTICS_LIMITS = { MAX_WINDOW_DAYS: 366, DEFAULT_WINDOW_DAYS: 30, TOP_N: 5 };
