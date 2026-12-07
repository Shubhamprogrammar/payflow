import mongoose, { Schema } from "mongoose";

export const AUTH_TOKEN_TYPES = ["EMAIL_VERIFICATION", "PASSWORD_RESET"] as const;
export type AuthTokenType = (typeof AUTH_TOKEN_TYPES)[number];

// one-time tokens sent by email. like sessions, only the hash is stored.
const authTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: AUTH_TOKEN_TYPES, required: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    // set when the link is used, so it only works once
    usedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: true, collection: "authTokens" },
);

authTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
authTokenSchema.index({ userId: 1, type: 1, usedAt: 1 });

export const AuthToken = mongoose.model("AuthToken", authTokenSchema);
