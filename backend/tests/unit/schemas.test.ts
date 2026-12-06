import {
  amountPaiseSchema,
  basisPointsSchema,
  idempotencyKeySchema,
  moneySchema,
  objectIdSchema,
  paginationQuerySchema,
} from "../../src/utils/validation.js";
import { describe, expect, it } from "vitest";

describe("common request schemas", () => {
  it("amountPaise accepts only non-negative integers within bounds", () => {
    expect(amountPaiseSchema.safeParse(100).success).toBe(true);
    expect(amountPaiseSchema.safeParse(10.5).success).toBe(false);
    expect(amountPaiseSchema.safeParse(-1).success).toBe(false);
    expect(amountPaiseSchema.safeParse("100").success).toBe(false);
    expect(amountPaiseSchema.safeParse(1e14).success).toBe(false);
  });

  it("money requires a supported currency", () => {
    expect(moneySchema.safeParse({ amountPaise: 100, currency: "INR" }).success).toBe(true);
    expect(moneySchema.safeParse({ amountPaise: 100, currency: "BTC" }).success).toBe(false);
  });

  it("basis points are integers in [0, 10000]", () => {
    expect(basisPointsSchema.safeParse(1000).success).toBe(true);
    expect(basisPointsSchema.safeParse(10_001).success).toBe(false);
    expect(basisPointsSchema.safeParse(2.5).success).toBe(false);
  });

  it("pagination coerces query strings and caps the limit", () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(paginationQuerySchema.parse({ page: "3", limit: "50" })).toEqual({ page: 3, limit: 50 });
    expect(paginationQuerySchema.safeParse({ limit: "500" }).success).toBe(false);
  });

  it("objectId and idempotency keys use strict formats", () => {
    expect(objectIdSchema.safeParse("64b7f9c2a1b2c3d4e5f60718").success).toBe(true);
    expect(objectIdSchema.safeParse({ $gt: "" }).success).toBe(false);
    expect(idempotencyKeySchema.safeParse("3f2b8c1e-9d4a-4f7e-8b6c-1a2b3c4d5e6f").success).toBe(
      true,
    );
    expect(idempotencyKeySchema.safeParse("short").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("has spaces in it!").success).toBe(false);
  });
});
