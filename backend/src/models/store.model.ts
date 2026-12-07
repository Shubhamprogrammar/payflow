import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { STORE_STATUSES } from "../config/constants.js";

// a picture stored on cloudinary. also used by products.
export const imageSchema = new Schema(
  {
    publicId: { type: String, required: true },
    url: { type: String, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    bytes: { type: Number, required: true },
  },
  { _id: false },
);

// where physical orders ship from (shipping rules come in phase 4)
const addressSchema = new Schema(
  {
    line1: { type: String, required: true, maxlength: 200 },
    line2: { type: String, default: null, maxlength: 200 },
    city: { type: String, required: true, maxlength: 100 },
    state: { type: String, required: true, maxlength: 100 },
    postalCode: { type: String, required: true, maxlength: 20 },
    country: { type: String, required: true, minlength: 2, maxlength: 2 },
  },
  { _id: false },
);

const storeSchema = new Schema(
  {
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true },
    // the seller's user, copied here so ownership checks need one query
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    // used in public urls: /stores/asha-crafts
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: { type: String, default: null, maxlength: 2000 },
    logo: { type: imageSchema, default: null },
    supportEmail: { type: String, required: true, lowercase: true },
    address: { type: addressSchema, required: true },
    status: { type: String, enum: STORE_STATUSES, required: true, default: "ACTIVE" },
    suspendedReason: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true, strict: true },
);

storeSchema.index({ sellerId: 1, createdAt: -1 });
storeSchema.index({ status: 1, createdAt: -1 });

export type StoreDocument = HydratedDocument<InferSchemaType<typeof storeSchema>>;

export const Store = mongoose.model("Store", storeSchema);

// what everyone may see
export const toPublicStore = (store: StoreDocument) => ({
  id: store._id.toString(),
  name: store.name,
  slug: store.slug,
  description: store.description ?? null,
  logoUrl: store.logo?.url ?? null,
  supportEmail: store.supportEmail,
  city: store.address.city,
  country: store.address.country,
  createdAt: store.createdAt.toISOString(),
});

// what the owner and admins see
export const toOwnerStore = (store: StoreDocument) => ({
  ...toPublicStore(store),
  sellerId: store.sellerId.toString(),
  status: store.status,
  suspendedReason: store.suspendedReason ?? null,
  address: {
    line1: store.address.line1,
    line2: store.address.line2 ?? null,
    city: store.address.city,
    state: store.address.state,
    postalCode: store.address.postalCode,
    country: store.address.country,
  },
  updatedAt: store.updatedAt.toISOString(),
});
