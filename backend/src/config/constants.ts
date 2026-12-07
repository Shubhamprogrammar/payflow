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
];

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  CUSTOMER: ["sellers:apply", "cart:use", "checkout:use", "orders:read-own", "refunds:request"],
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
  // only set by the system for RECOVERY refunds
  "PAYMENT_RECOVERY",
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
