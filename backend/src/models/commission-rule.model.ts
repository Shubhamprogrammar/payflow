import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { CHECKOUT_LIMITS, COMMISSION_SCOPES } from "../config/constants.js";

// the platform's cut, in basis points (1000 = 10%). the most specific active
// rule wins: SELLER > CATEGORY > GLOBAL > DEFAULT_COMMISSION_BPS.
// orders copy the rate they used, so changing a rule never changes old orders.
const commissionRuleSchema = new Schema(
  {
    scope: { type: String, enum: COMMISSION_SCOPES, required: true, immutable: true },
    // set for CATEGORY rules only
    category: { type: String, default: null, immutable: true },
    // set for SELLER rules only
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", default: null, immutable: true },
    rateBps: {
      type: Number,
      required: true,
      min: 0,
      max: CHECKOUT_LIMITS.MAX_COMMISSION_BPS,
      validate: { validator: Number.isInteger, message: "{PATH} must be a whole number" },
    },
    active: { type: Boolean, required: true, default: true },
    note: { type: String, default: null, maxlength: 300 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, strict: true, collection: "commissionRules" },
);

// at most one active rule per target, even if two admins save at the same time
commissionRuleSchema.index(
  { scope: 1, category: 1, sellerId: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);

export type CommissionRuleDocument = HydratedDocument<InferSchemaType<typeof commissionRuleSchema>>;

export const CommissionRule = mongoose.model("CommissionRule", commissionRuleSchema);

export const toCommissionRuleResponse = (rule: CommissionRuleDocument) => ({
  id: rule._id.toString(),
  scope: rule.scope,
  category: rule.category ?? null,
  sellerId: rule.sellerId ? rule.sellerId.toString() : null,
  rateBps: rule.rateBps,
  active: rule.active,
  note: rule.note ?? null,
  createdBy: rule.createdBy.toString(),
  createdAt: rule.createdAt.toISOString(),
  updatedAt: rule.updatedAt.toISOString(),
});
