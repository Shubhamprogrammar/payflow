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
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ADMIN_PERMISSIONS: Permission[] = [
  "users:read",
  "users:suspend",
  "users:change-role",
  "sellers:read",
  "sellers:review",
];

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  CUSTOMER: ["sellers:apply"],
  SELLER: [],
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
