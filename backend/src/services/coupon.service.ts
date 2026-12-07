import mongoose from "mongoose";
import { z } from "zod";
import { BASIS_POINTS_PER_UNIT } from "../config/constants.js";
import { Coupon, toCouponResponse } from "../models/coupon.model.js";
import { badRequest, conflict, isDuplicateKeyError, notFound } from "../utils/errors.js";
import {
  amountPaiseSchema,
  currencySchema,
  objectIdSchema,
  paginationQuerySchema,
} from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import { getApprovedSeller } from "./seller.service.js";
import { getOwnedStore } from "./store.service.js";

// ---------- input schemas ----------

export const couponCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{2,29}$/, "3-30 letters, digits, '-' or '_'");

const usageLimitSchema = z.number().int().min(1).max(1_000_000).nullable();

const couponBase = z.object({
  storeId: objectIdSchema,
  code: couponCodeSchema,
  currency: currencySchema.default("INR"),
  minOrderPaise: amountPaiseSchema.default(0),
  startsAt: z.iso.datetime({ offset: true }).optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  usageLimit: usageLimitSchema.optional(),
});

export const createCouponSchema = z
  .discriminatedUnion("kind", [
    couponBase.extend({
      kind: z.literal("PERCENT"),
      // 1 = 0.01% ... 10000 = 100%
      percentBps: z.number().int().min(1).max(BASIS_POINTS_PER_UNIT),
      maxDiscountPaise: amountPaiseSchema.min(1).nullable().optional(),
    }),
    couponBase.extend({
      kind: z.literal("FLAT"),
      amountPaise: amountPaiseSchema.min(1),
    }),
  ])
  .refine(
    (c) => !c.expiresAt || new Date(c.expiresAt) > new Date(c.startsAt ?? Date.now()),
    "expiresAt must be after startsAt",
  );

// the discount itself cannot change: a code must keep meaning what it meant
// when customers saw it. make a new coupon instead.
export const updateCouponSchema = z
  .object({
    active: z.boolean(),
    expiresAt: z.iso.datetime({ offset: true }).nullable(),
    usageLimit: usageLimitSchema,
    minOrderPaise: amountPaiseSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Send at least one field to change");

export const myCouponsQuerySchema = paginationQuerySchema.extend({
  storeId: objectIdSchema.optional(),
});

export type CreateCouponInput = z.infer<typeof createCouponSchema>;

// ---------- actions (seller) ----------

export const createCoupon = async (user: AuthUser, input: CreateCouponInput, meta: RequestMeta) => {
  const seller = await getApprovedSeller(user.id);
  const store = await getOwnedStore(user.id, input.storeId);

  try {
    const coupon = await Coupon.create({
      storeId: store._id,
      sellerId: seller._id,
      ownerUserId: user.id,
      code: input.code,
      kind: input.kind,
      percentBps: input.kind === "PERCENT" ? input.percentBps : null,
      maxDiscountPaise: input.kind === "PERCENT" ? (input.maxDiscountPaise ?? null) : null,
      amountPaise: input.kind === "FLAT" ? input.amountPaise : null,
      currency: input.currency,
      minOrderPaise: input.minOrderPaise,
      startsAt: input.startsAt ? new Date(input.startsAt) : new Date(),
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      usageLimit: input.usageLimit ?? null,
    });
    await recordAudit({
      actorId: user.id,
      action: "coupon.created",
      targetType: "Coupon",
      targetId: coupon._id.toString(),
      metadata: { code: coupon.code, storeId: input.storeId },
      ip: meta.ip,
      requestId: meta.requestId,
    });
    return toCouponResponse(coupon);
  } catch (error) {
    if (isDuplicateKeyError(error)) throw conflict("This coupon code is already taken");
    throw error;
  }
};

export const listMyCoupons = async (
  userId: string,
  query: z.infer<typeof myCouponsQuerySchema>,
) => {
  const filter: Record<string, unknown> = { ownerUserId: userId };
  if (query.storeId) filter.storeId = query.storeId;
  const [coupons, total] = await Promise.all([
    Coupon.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Coupon.countDocuments(filter),
  ]);
  return { coupons: coupons.map(toCouponResponse), total };
};

export const updateCoupon = async (
  user: AuthUser,
  couponId: string,
  input: z.infer<typeof updateCouponSchema>,
  meta: RequestMeta,
) => {
  await getApprovedSeller(user.id);
  const coupon = await Coupon.findOne({ _id: couponId, ownerUserId: user.id });
  if (!coupon) throw notFound("Coupon not found");

  if (input.expiresAt && new Date(input.expiresAt) <= coupon.startsAt) {
    throw badRequest("expiresAt must be after startsAt");
  }
  const changes: Record<string, unknown> = {};
  if (input.active !== undefined) changes.active = input.active;
  if (input.minOrderPaise !== undefined) changes.minOrderPaise = input.minOrderPaise;
  if (input.expiresAt !== undefined) {
    changes.expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  }

  const filter: Record<string, unknown> = { _id: couponId, ownerUserId: user.id };
  if (input.usageLimit !== undefined) {
    changes.usageLimit = input.usageLimit;
    // only if the uses already taken still fit (checked in the same atomic write)
    if (input.usageLimit !== null) filter.used = mongoose.trusted({ $lte: input.usageLimit });
  }

  const updated = await Coupon.findOneAndUpdate(
    filter,
    { $set: changes },
    { returnDocument: "after", runValidators: true },
  );
  if (!updated) throw conflict("usageLimit cannot be lower than the uses already taken");

  await recordAudit({
    actorId: user.id,
    action: "coupon.updated",
    targetType: "Coupon",
    targetId: couponId,
    metadata: { changes: Object.keys(changes) },
    ip: meta.ip,
    requestId: meta.requestId,
  });
  return toCouponResponse(updated);
};
