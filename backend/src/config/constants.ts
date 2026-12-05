/**
 * Application-wide constants. Values are `as const` tuples so they can drive both
 * TypeScript unions and Zod enums.
 */

export const API_PREFIX = "/api/v1" as const;

export const USER_ROLES = ["CUSTOMER", "SELLER", "ADMIN", "SUPER_ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/**
 * ISO 4217 currencies supported by the platform. Every amount is stored in the
 * currency's minor unit (paise for INR, cents for USD) as an integer.
 */
export const SUPPORTED_CURRENCIES = ["INR", "USD"] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

/** Minor units per major unit. Both supported currencies use 2 decimal places. */
export const CURRENCY_MINOR_UNITS: Readonly<Record<CurrencyCode, number>> = {
  INR: 100,
  USD: 100,
};

/** 10_000 basis points = 100%. Commission rates are stored in basis points. */
export const BASIS_POINTS_PER_UNIT = 10_000;

/**
 * Upper bound for a single monetary amount in minor units. Keeps every
 * intermediate product (amount × basis points) far below Number.MAX_SAFE_INTEGER
 * when computed with BigInt and converted back. 10^13 paise = ₹100 billion.
 */
export const MAX_AMOUNT_MINOR = 10_000_000_000_000;

export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "BAD_REQUEST",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "SERVICE_UNAVAILABLE",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,
} as const;

export const HEADERS = {
  REQUEST_ID: "x-request-id",
  IDEMPOTENCY_KEY: "idempotency-key",
} as const;
