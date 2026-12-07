import mongoose from "mongoose";
import { z } from "zod";
import { MARKETPLACE_LIMITS, STORE_STATUSES, type StoreStatus } from "../config/constants.js";
import { runInTransaction } from "../config/db.js";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import { Seller } from "../models/seller.model.js";
import { Store, toOwnerStore, toPublicStore } from "../models/store.model.js";
import { conflict, forbidden, isDuplicateKeyError, notFound } from "../utils/errors.js";
import { paginationQuerySchema, slugify, slugSchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";
import { getApprovedSeller, syncSellerVisibility } from "./seller.service.js";
import { uploadCheckedImage, type FileStorage } from "./storage.service.js";

// what the marketplace services need from outside (built once in app.ts)
export interface MarketplaceDeps {
  config: AppConfig;
  logger: Logger;
  storage: FileStorage;
}

// ---------- input schemas ----------

const addressSchema = z.object({
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().min(3).max(20),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Country must be a 2-letter ISO code, e.g. IN"),
});

export const createStoreSchema = z.object({
  name: z.string().trim().min(2).max(80),
  // optional, made from the name if left out. cannot be changed later (it is in urls).
  slug: slugSchema.optional(),
  description: z.string().trim().max(2000).optional(),
  supportEmail: z.string().trim().toLowerCase().pipe(z.email()),
  address: addressSchema,
});

export const updateStoreSchema = createStoreSchema
  .omit({ slug: true })
  .partial()
  .refine((value) => Object.keys(value).length > 0, "Send at least one field to change");

export const listStoresQuerySchema = paginationQuerySchema.extend({
  status: z.enum(STORE_STATUSES).optional(),
});

export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export type CreateStoreInput = z.infer<typeof createStoreSchema>;
export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;

// ---------- helpers ----------

// a store the user owns. someone else's store answers 404, not 403, so nobody
// can find out which store ids exist.
export const getOwnedStore = async (userId: string, storeId: string) => {
  const store = await Store.findOne({ _id: storeId, ownerUserId: userId });
  if (!store) throw notFound("Store not found");
  return store;
};

// deleting the old file is cleanup: if it fails we log it, the request still worked
export const deleteQuietly = async (
  deps: MarketplaceDeps,
  what: string,
  remove: () => Promise<void>,
) => {
  try {
    await remove();
  } catch (error) {
    deps.logger.warn({ err: error, what }, "Could not delete old file from storage");
  }
};

// ---------- seller actions ----------

export const createStore = async (user: AuthUser, input: CreateStoreInput, meta: RequestMeta) => {
  const seller = await getApprovedSeller(user.id);

  const count = await Store.countDocuments({ sellerId: seller._id });
  if (count >= MARKETPLACE_LIMITS.STORES_PER_SELLER) {
    throw conflict(`A seller can have at most ${MARKETPLACE_LIMITS.STORES_PER_SELLER} stores`);
  }

  const slug = input.slug ?? slugify(input.name);
  const parsedSlug = slugSchema.safeParse(slug);
  if (!parsedSlug.success) throw conflict("Choose a different store URL (slug)");

  try {
    const store = await Store.create({
      sellerId: seller._id,
      ownerUserId: user.id,
      name: input.name,
      slug: parsedSlug.data,
      description: input.description ?? null,
      supportEmail: input.supportEmail,
      address: { ...input.address, line2: input.address.line2 ?? null },
    });
    await recordAudit({
      actorId: user.id,
      action: "store.created",
      targetType: "Store",
      targetId: store._id.toString(),
      ip: meta.ip,
      requestId: meta.requestId,
    });
    return toOwnerStore(store);
  } catch (error) {
    if (isDuplicateKeyError(error)) throw conflict("This store URL (slug) is already taken");
    throw error;
  }
};

export const listMyStores = async (userId: string) => {
  const stores = await Store.find({ ownerUserId: userId }).sort({ createdAt: -1 });
  return stores.map(toOwnerStore);
};

export const getMyStore = async (userId: string, storeId: string) =>
  toOwnerStore(await getOwnedStore(userId, storeId));

export const updateStore = async (user: AuthUser, storeId: string, input: UpdateStoreInput) => {
  await getApprovedSeller(user.id);
  await getOwnedStore(user.id, storeId);

  const changes: Record<string, unknown> = {};
  if (input.name !== undefined) changes.name = input.name;
  if (input.description !== undefined) changes.description = input.description;
  if (input.supportEmail !== undefined) changes.supportEmail = input.supportEmail;
  if (input.address !== undefined) {
    changes.address = { ...input.address, line2: input.address.line2 ?? null };
  }

  const store = await Store.findOneAndUpdate(
    { _id: storeId, ownerUserId: user.id },
    { $set: changes },
    { returnDocument: "after", runValidators: true },
  );
  if (!store) throw notFound("Store not found");
  return toOwnerStore(store);
};

// the seller closes (INACTIVE) or reopens (ACTIVE) their own store.
// a store suspended by an admin stays suspended.
export const setStoreOpen = async (
  user: AuthUser,
  storeId: string,
  open: boolean,
  meta: RequestMeta,
) => {
  const seller = await getApprovedSeller(user.id);
  const store = await getOwnedStore(user.id, storeId);
  if (store.status === "SUSPENDED") throw forbidden("This store was suspended by an admin");

  const from = open ? "INACTIVE" : "ACTIVE";
  const to = open ? "ACTIVE" : "INACTIVE";

  return runInTransaction(async (session) => {
    const updated = await Store.findOneAndUpdate(
      { _id: storeId, ownerUserId: user.id, status: from },
      { $set: { status: to } },
      { returnDocument: "after", session },
    );
    if (!updated) throw conflict(`Store is not ${from.toLowerCase()}`);

    await syncSellerVisibility(seller._id.toString(), session);
    await recordAudit(
      {
        actorId: user.id,
        action: open ? "store.opened" : "store.closed",
        targetType: "Store",
        targetId: storeId,
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toOwnerStore(updated);
  });
};

export const uploadStoreLogo = async (
  user: AuthUser,
  storeId: string,
  data: Buffer,
  deps: MarketplaceDeps,
) => {
  await getApprovedSeller(user.id);
  const store = await getOwnedStore(user.id, storeId);
  const oldLogo = store.logo;

  const logo = await uploadCheckedImage(deps.storage, data, "stores", deps.config);

  const updated = await Store.findOneAndUpdate(
    { _id: storeId, ownerUserId: user.id },
    { $set: { logo } },
    { returnDocument: "after" },
  );
  if (!updated) {
    // the store vanished meanwhile, do not leave the new file behind
    await deleteQuietly(deps, "logo", () => deps.storage.deleteImage(logo.publicId));
    throw notFound("Store not found");
  }

  if (oldLogo) await deleteQuietly(deps, "logo", () => deps.storage.deleteImage(oldLogo.publicId));
  return toOwnerStore(updated);
};

// ---------- public ----------

// only open stores of active sellers can be visited
export const getPublicStore = async (slug: string) => {
  const store = await Store.findOne({ slug: slug.toLowerCase(), status: "ACTIVE" });
  if (!store) throw notFound("Store not found");
  const sellerActive = await Seller.exists({ _id: store.sellerId, status: "APPROVED" });
  if (!sellerActive) throw notFound("Store not found");
  return toPublicStore(store);
};

// ---------- admin ----------

export const listStores = async (query: z.infer<typeof listStoresQuerySchema>) => {
  const filter = query.status ? { status: query.status } : {};
  const [stores, total] = await Promise.all([
    Store.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Store.countDocuments(filter),
  ]);
  return { stores: stores.map(toOwnerStore), total };
};

const changeStoreStatusAsAdmin = async (
  actor: AuthUser,
  storeId: string,
  from: StoreStatus[],
  to: "ACTIVE" | "SUSPENDED",
  reason: string | null,
  meta: RequestMeta,
) => {
  return runInTransaction(async (session) => {
    const store = await Store.findOneAndUpdate(
      // sanitizeFilter is on, so our own $in must be marked trusted
      { _id: storeId, status: mongoose.trusted<{ $in: StoreStatus[] }>({ $in: from }) },
      { $set: { status: to, suspendedReason: reason } },
      { returnDocument: "after", session },
    );
    if (!store) {
      const exists = await Store.exists({ _id: storeId }).session(session);
      if (!exists) throw notFound("Store not found");
      throw conflict(to === "SUSPENDED" ? "Store is already suspended" : "Store is not suspended");
    }
    await syncSellerVisibility(store.sellerId.toString(), session);
    await recordAudit(
      {
        actorId: actor.id,
        action: to === "SUSPENDED" ? "store.suspended" : "store.reinstated",
        targetType: "Store",
        targetId: storeId,
        metadata: reason ? { reason } : {},
        ip: meta.ip,
        requestId: meta.requestId,
      },
      session,
    );
    return toOwnerStore(store);
  });
};

export const suspendStore = (actor: AuthUser, storeId: string, reason: string, meta: RequestMeta) =>
  changeStoreStatusAsAdmin(actor, storeId, ["ACTIVE", "INACTIVE"], "SUSPENDED", reason, meta);

export const reinstateStore = (actor: AuthUser, storeId: string, meta: RequestMeta) =>
  changeStoreStatusAsAdmin(actor, storeId, ["SUSPENDED"], "ACTIVE", null, meta);
