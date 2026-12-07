import type { Request } from "express";
import { z } from "zod";
import {
  MAX_AMOUNT_MINOR,
  PAGINATION,
  SUPPORTED_CURRENCIES,
  USER_ROLES,
} from "../config/constants.js";
import type { ApiErrorDetail } from "../types/api.js";
import { validationError } from "./errors.js";

// ---------- common schemas ----------

export const objectIdSchema = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, "Must be a valid 24-character hex ObjectId");

export const currencySchema = z.enum(SUPPORTED_CURRENCIES);

export const userRoleSchema = z.enum(USER_ROLES);

// whole number of paise only, no decimals or negatives
export const amountPaiseSchema = z
  .number()
  .int("Amount must be an integer number of paise")
  .nonnegative()
  .max(MAX_AMOUNT_MINOR);

export const moneySchema = z.object({
  amountPaise: amountPaiseSchema,
  currency: currencySchema,
});

// 1000 basis points = 10%
export const basisPointsSchema = z.number().int().min(0).max(10_000);

// query values come as strings, so we convert them to numbers
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
});

export const idempotencyKeySchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "Idempotency-Key may only contain letters, digits, '-' and '_'");

// ---------- request validation ----------

interface RequestSchemas<B, Q, P> {
  body?: z.ZodType<B>;
  query?: z.ZodType<Q>;
  params?: z.ZodType<P>;
}

// checks body, query and params in one go and throws a single 400 with all the problems.
// zod also removes any extra fields the client sent, so use the returned values, not req.body.
export const validateRequest = <B = undefined, Q = undefined, P = undefined>(
  req: Request,
  schemas: RequestSchemas<B, Q, P>,
) => {
  const errors: ApiErrorDetail[] = [];

  const check = <T>(where: string, schema: z.ZodType<T> | undefined, value: unknown) => {
    if (!schema) return undefined;
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    for (const issue of result.error.issues) {
      errors.push({ path: [where, ...issue.path.map(String)].join("."), message: issue.message });
    }
    return undefined;
  };

  const body = check("body", schemas.body, req.body);
  const query = check("query", schemas.query, req.query);
  const params = check("params", schemas.params, req.params);

  if (errors.length > 0) throw validationError(errors);

  // if we reach here every schema passed
  return { body: body as B, query: query as Q, params: params as P };
};

// ---------- slugs ----------

// "Asha's Crafts & Co." -> "ashas-crafts-co"
export const slugify = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // é -> e
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");

// words that are also route names, so a store called "mine" would be unreachable
const RESERVED_SLUGS = ["mine", "new", "admin", "api", "search"];

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, digits and single dashes")
  .refine((slug) => !RESERVED_SLUGS.includes(slug), "This name is reserved");
