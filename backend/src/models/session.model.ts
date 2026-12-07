import mongoose, { Schema, type InferSchemaType } from "mongoose";

// one row per refresh token. we only store the sha-256 hash of the token,
// so a database leak does not give anyone a working token.
//
// every login starts a new "family". each refresh uses up the current token and
// creates the next one in the same family. if a used token shows up again,
// someone copied it, so the whole family is revoked.
const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    familyId: { type: String, required: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    // set when the token was swapped for a new one (normal refresh)
    usedAt: { type: Date, default: null },
    // set on logout, reuse detection, password reset, suspension
    revokedAt: { type: Date, default: null },
    userAgent: { type: String, default: null, maxlength: 512 },
    ip: { type: String, default: null },
  },
  { timestamps: true, strict: true },
);

// mongodb deletes expired sessions by itself
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ userId: 1, revokedAt: 1 });
sessionSchema.index({ familyId: 1 });

export type SessionFields = InferSchemaType<typeof sessionSchema>;

export const Session = mongoose.model("Session", sessionSchema);
