/**
 * Reusable Zod schemas for request validation (ids, money, pagination, idempotency keys).
 */
import {
  MAX_AMOUNT_MINOR,
  PAGINATION,
  SUPPORTED_CURRENCIES,
  USER_ROLES,
} from "../config/constants.js";
import { z } from "zod";

export const objectIdSchema = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, "Must be a valid 24-character hex ObjectId");

export const currencySchema = z.enum(SUPPORTED_CURRENCIES);

export const userRoleSchema = z.enum(USER_ROLES);

/** Integer minor-unit amount. Rejects floats, negatives, NaN and unsafe magnitudes. */
export const amountPaiseSchema = z
  .number()
  .int("Amount must be an integer number of paise")
  .nonnegative()
  .max(MAX_AMOUNT_MINOR);

export const moneySchema = z.object({
  amountPaise: amountPaiseSchema,
  currency: currencySchema,
});

/** Basis points: integer in [0, 10000]. 1000 bps = 10%. */
export const basisPointsSchema = z.number().int().min(0).max(10_000);

/** Query-string pagination; values arrive as strings and are coerced. */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/**
 * Idempotency-Key header: opaque client-generated token (UUIDs recommended).
 * Restricted charset keeps keys safe to log and index.
 */
export const idempotencyKeySchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "Idempotency-Key may only contain letters, digits, '-' and '_'");
