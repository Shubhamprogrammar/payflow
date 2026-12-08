import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import { SELLER_BUSINESS_TYPES, SELLER_STATUSES } from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import { OutboxEvent } from "../models/outbox-event.model.js";
import { Product } from "../models/product.model.js";
import { Seller, toPublicSeller } from "../models/seller.model.js";
import { Store } from "../models/store.model.js";
import { User } from "../models/user.model.js";
import { conflict, forbidden, isDuplicateKeyError, notFound } from "../utils/errors.js";
import { paginationQuerySchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";

// ---------- input schemas ----------

export const sellerApplicationSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  businessType: z.enum(SELLER_BUSINESS_TYPES),
  // E.164 style, e.g. +919876543210
  phone: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, "Phone must be in international format, e.g. +919876543210"),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Country must be a 2-letter ISO code, e.g. IN"),
  description: z.string().trim().max(1000).optional(),
});

export const listSellersQuerySchema = paginationQuerySchema.extend({
  status: z.enum(SELLER_STATUSES).optional(),
});

export const rejectSellerSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export const suspendSellerSchema = rejectSellerSchema;

export type SellerApplication = z.infer<typeof sellerApplicationSchema>;
export type ListSellersQuery = z.infer<typeof listSellersQuerySchema>;

// ---------- helpers used by other services ----------

// the seller profile of a logged-in user, only if it is approved. store and
// product management start with this, so a suspended seller is locked out at once.
export const getApprovedSeller = async (userId: string) => {
  const seller = await Seller.findOne({ userId });
  if (seller?.status !== "APPROVED") throw forbidden("Your seller account is not active");
  return seller;
};

// products are shown in the catalogue only while their store is ACTIVE and the
// seller is APPROVED. we copy that into product.storeVisible so the catalogue
// query stays simple. call this (inside the same transaction) whenever a store or
// seller status changes.
export const syncSellerVisibility = async (sellerId: string, session: ClientSession) => {
  const seller = await Seller.findById(sellerId).session(session);
  const stores = await Store.find({ sellerId }).session(session);
  const openStoreIds = stores.filter((s) => s.status === "ACTIVE").map((s) => s._id);

  if (seller?.status !== "APPROVED") {
    await Product.updateMany({ sellerId }, { $set: { storeVisible: false } }, { session });
    return;
  }
  await Product.updateMany(
    { sellerId, storeId: mongoose.trusted({ $in: openStoreIds }) },
    { $set: { storeVisible: true } },
    { session },
  );
  await Product.updateMany(
    { sellerId, storeId: mongoose.trusted({ $nin: openStoreIds }) },
    { $set: { storeVisible: false } },
    { session },
  );
};

// ---------- seller actions ----------

export const applyAsSeller = async (
  user: AuthUser,
  input: SellerApplication,
  meta: RequestMeta,
) => {
  if (user.role !== "CUSTOMER") throw conflict("Only customer accounts can apply as sellers");
  if (!user.emailVerified) throw forbidden("Verify your email before applying as a seller");

  const existing = await Seller.findOne({ userId: user.id });
  if (existing && existing.status !== "REJECTED") {
    throw conflict(`You already have a seller application (status: ${existing.status})`);
  }

  const fields = {
    businessName: input.businessName,
    businessType: input.businessType,
    phone: input.phone,
    country: input.country,
    description: input.description ?? null,
  };

  return runInTransaction(async (session) => {
    let seller;
    if (existing) {
      // a rejected seller may apply again with fixed details
      seller = await Seller.findOneAndUpdate(
        { _id: existing._id, status: "REJECTED" },
        {
          $set: {
            ...fields,
            status: "PENDING",
            rejectionReason: null,
            reviewedBy: null,
            reviewedAt: null,
          },
        },
        { returnDocument: "after", session },
      );
      if (!seller) throw conflict("Your seller application changed, try again");
    } else {
      try {
        [seller] = await Seller.create([{ userId: user.id, ...fields }], { session });
      } catch (error) {
        // the same user applied twice at the same moment
        if (isDuplicateKeyError(error)) throw conflict("You already have a seller application");
        throw error;
      }
      if (!seller) throw new Error("Seller was not created");
    }

    await recordAudit(
      {
        actorId: user.id,
        action: "seller.applied",
        targetType: "Seller",
        targetId: seller._id.toString(),
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toPublicSeller(seller);
  });
};

export const getMySellerProfile = async (userId: string) => {
  const seller = await Seller.findOne({ userId });
  if (!seller) throw notFound("You have not applied as a seller");
  return toPublicSeller(seller);
};

// ---------- admin actions ----------

export const listSellers = async (query: ListSellersQuery) => {
  const filter = query.status ? { status: query.status } : {};
  const [sellers, total] = await Promise.all([
    Seller.find(filter)
      .sort({ createdAt: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Seller.countDocuments(filter),
  ]);
  return { sellers: sellers.map(toPublicSeller), total };
};

export const getSellerById = async (sellerId: string) => {
  const seller = await Seller.findById(sellerId);
  if (!seller) throw notFound("Seller not found");
  return toPublicSeller(seller);
};

// approving does two things together: the profile becomes APPROVED and the user
// becomes a SELLER. if either fails, neither happens.
export const approveSeller = async (actor: AuthUser, sellerId: string, meta: RequestMeta) => {
  return runInTransaction(async (session) => {
    const seller = await Seller.findOneAndUpdate(
      { _id: sellerId, status: "PENDING" },
      { $set: { status: "APPROVED", reviewedBy: actor.id, reviewedAt: new Date() } },
      { returnDocument: "after", session },
    );
    if (!seller) {
      const exists = await Seller.exists({ _id: sellerId }).session(session);
      if (!exists) throw notFound("Seller not found");
      throw conflict("Only pending applications can be approved");
    }

    // the user must still be a plain customer (not suspended, not made admin meanwhile)
    const user = await User.findOneAndUpdate(
      { _id: seller.userId, role: "CUSTOMER", status: "ACTIVE" },
      { $set: { role: "SELLER" } },
      { returnDocument: "after", session },
    );
    if (!user) throw conflict("The applicant is no longer an active customer");
    await OutboxEvent.create(
      [
        {
          type: "seller.approved",
          aggregateType: "Seller",
          aggregateId: sellerId,
          payload: { userId: seller.userId.toString() },
        },
      ],
      { session },
    );

    await recordAudit(
      {
        actorId: actor.id,
        action: "seller.approved",
        targetType: "Seller",
        targetId: sellerId,
        metadata: { userId: seller.userId.toString() },
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toPublicSeller(seller);
  });
};

export const rejectSeller = async (
  actor: AuthUser,
  sellerId: string,
  reason: string,
  meta: RequestMeta,
) => {
  return runInTransaction(async (session) => {
    const seller = await Seller.findOneAndUpdate(
      { _id: sellerId, status: "PENDING" },
      {
        $set: {
          status: "REJECTED",
          rejectionReason: reason,
          reviewedBy: actor.id,
          reviewedAt: new Date(),
        },
      },
      { returnDocument: "after", session },
    );
    if (!seller) {
      const exists = await Seller.exists({ _id: sellerId }).session(session);
      if (!exists) throw notFound("Seller not found");
      throw conflict("Only pending applications can be rejected");
    }
    await OutboxEvent.create(
      [
        {
          type: "seller.rejected",
          aggregateType: "Seller",
          aggregateId: sellerId,
          payload: { userId: seller.userId.toString(), reason },
        },
      ],
      { session },
    );

    await recordAudit(
      {
        actorId: actor.id,
        action: "seller.rejected",
        targetType: "Seller",
        targetId: sellerId,
        metadata: { reason },
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toPublicSeller(seller);
  });
};

// an admin takes a seller off the marketplace: their stores and products
// disappear from the catalogue and they can no longer manage them
export const suspendSeller = async (
  actor: AuthUser,
  sellerId: string,
  reason: string,
  meta: RequestMeta,
) => {
  return runInTransaction(async (session) => {
    const seller = await Seller.findOneAndUpdate(
      { _id: sellerId, status: "APPROVED" },
      { $set: { status: "SUSPENDED" } },
      { returnDocument: "after", session },
    );
    if (!seller) {
      const exists = await Seller.exists({ _id: sellerId }).session(session);
      if (!exists) throw notFound("Seller not found");
      throw conflict("Only approved sellers can be suspended");
    }
    await syncSellerVisibility(sellerId, session);
    await recordAudit(
      {
        actorId: actor.id,
        action: "seller.suspended",
        targetType: "Seller",
        targetId: sellerId,
        metadata: { reason },
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toPublicSeller(seller);
  });
};

export const reactivateSeller = async (actor: AuthUser, sellerId: string, meta: RequestMeta) => {
  return runInTransaction(async (session) => {
    const seller = await Seller.findOneAndUpdate(
      { _id: sellerId, status: "SUSPENDED" },
      { $set: { status: "APPROVED" } },
      { returnDocument: "after", session },
    );
    if (!seller) {
      const exists = await Seller.exists({ _id: sellerId }).session(session);
      if (!exists) throw notFound("Seller not found");
      throw conflict("Seller is not suspended");
    }
    await syncSellerVisibility(sellerId, session);
    await recordAudit(
      {
        actorId: actor.id,
        action: "seller.reactivated",
        targetType: "Seller",
        targetId: sellerId,
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toPublicSeller(seller);
  });
};
