export const API_PREFIX = "/api/v1";

export const USER_ROLES = ["CUSTOMER", "SELLER", "ADMIN", "SUPER_ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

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
};
