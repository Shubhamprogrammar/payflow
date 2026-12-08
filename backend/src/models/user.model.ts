import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { USER_ROLES, USER_STATUSES } from "../config/constants.js";

const userSchema = new Schema(
  {
    // always saved in lowercase so "A@x.com" and "a@x.com" are the same account
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // select: false so a normal find() never returns the hash by accident
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: USER_ROLES, required: true, default: "CUSTOMER" },
    status: { type: String, enum: USER_STATUSES, required: true, default: "ACTIVE" },
    emailVerifiedAt: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: null },
    // access tokens issued before this time are rejected. bumped on password
    // change/reset, "log out everywhere" and suspension.
    tokensValidAfter: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    // notification emails (orders, refunds, bookings, payouts). account emails
    // (verification, password reset) are always sent.
    notifyByEmail: { type: Boolean, required: true, default: true },
  },
  { timestamps: true, strict: true },
);

// admin user list filters by role/status and sorts by newest
userSchema.index({ role: 1, status: 1, createdAt: -1 });

export type UserFields = InferSchemaType<typeof userSchema>;
export type UserDocument = HydratedDocument<UserFields>;

export const User = mongoose.model("User", userSchema);

// the only shape of a user we ever send to clients
export const toPublicUser = (user: UserDocument) => ({
  id: user._id.toString(),
  email: user.email,
  name: user.name,
  role: user.role,
  status: user.status,
  emailVerified: user.emailVerifiedAt !== null,
  createdAt: user.createdAt.toISOString(),
});

export type PublicUser = ReturnType<typeof toPublicUser>;
