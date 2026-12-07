import type { ClientSession } from "mongoose";
import { z } from "zod";
import { CHECKOUT_LIMITS, COMMISSION_SCOPES, PRODUCT_CATEGORIES } from "../config/constants.js";
import { CommissionRule, toCommissionRuleResponse } from "../models/commission-rule.model.js";
import { Seller } from "../models/seller.model.js";
import { conflict, isDuplicateKeyError, notFound } from "../utils/errors.js";
import type { CommissionRuleInput } from "../utils/pricing.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import { recordAudit } from "./audit.service.js";
import type { AuthUser, RequestMeta } from "./auth.service.js";

// ---------- input schemas ----------

const rateSchema = z.number().int().min(0).max(CHECKOUT_LIMITS.MAX_COMMISSION_BPS);
const noteSchema = z.string().trim().max(300).nullable().optional();

export const createCommissionRuleSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("GLOBAL"), rateBps: rateSchema, note: noteSchema }),
  z.object({
    scope: z.literal("CATEGORY"),
    category: z.enum(PRODUCT_CATEGORIES),
    rateBps: rateSchema,
    note: noteSchema,
  }),
  z.object({
    scope: z.literal("SELLER"),
    sellerId: objectIdSchema,
    rateBps: rateSchema,
    note: noteSchema,
  }),
]);

export const updateCommissionRuleSchema = z
  .object({ rateBps: rateSchema, active: z.boolean(), note: noteSchema })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Send at least one field to change");

export const listCommissionRulesQuerySchema = paginationQuerySchema.extend({
  scope: z.enum(COMMISSION_SCOPES).optional(),
  active: z.enum(["true", "false"]).optional(),
});

const ACTIVE_RULE_EXISTS = "An active rule already exists for this target, change that one instead";

// ---------- used by checkout ----------

export const loadActiveCommissionRules = async (
  session?: ClientSession,
): Promise<CommissionRuleInput[]> => {
  const rules = await CommissionRule.find({ active: true }, null, { session });
  return rules.map((rule) => ({
    scope: rule.scope,
    category: rule.category ?? null,
    sellerId: rule.sellerId ? rule.sellerId.toString() : null,
    rateBps: rule.rateBps,
  }));
};

// ---------- admin ----------

export const createCommissionRule = async (
  actor: AuthUser,
  input: z.infer<typeof createCommissionRuleSchema>,
  meta: RequestMeta,
) => {
  if (input.scope === "SELLER" && !(await Seller.exists({ _id: input.sellerId }))) {
    throw notFound("Seller not found");
  }
  try {
    const rule = await CommissionRule.create({
      scope: input.scope,
      category: input.scope === "CATEGORY" ? input.category : null,
      sellerId: input.scope === "SELLER" ? input.sellerId : null,
      rateBps: input.rateBps,
      note: input.note ?? null,
      createdBy: actor.id,
    });
    await recordAudit({
      actorId: actor.id,
      action: "commission_rule.created",
      targetType: "CommissionRule",
      targetId: rule._id.toString(),
      metadata: { scope: rule.scope, rateBps: rule.rateBps },
      ip: meta.ip,
      requestId: meta.requestId,
    });
    return toCommissionRuleResponse(rule);
  } catch (error) {
    if (isDuplicateKeyError(error)) throw conflict(ACTIVE_RULE_EXISTS);
    throw error;
  }
};

export const listCommissionRules = async (
  query: z.infer<typeof listCommissionRulesQuerySchema>,
) => {
  const filter: Record<string, unknown> = {};
  if (query.scope) filter.scope = query.scope;
  if (query.active) filter.active = query.active === "true";
  const [rules, total] = await Promise.all([
    CommissionRule.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    CommissionRule.countDocuments(filter),
  ]);
  return { rules: rules.map(toCommissionRuleResponse), total };
};

export const updateCommissionRule = async (
  actor: AuthUser,
  ruleId: string,
  input: z.infer<typeof updateCommissionRuleSchema>,
  meta: RequestMeta,
) => {
  const before = await CommissionRule.findById(ruleId);
  if (!before) throw notFound("Commission rule not found");

  const changes: Record<string, unknown> = {};
  if (input.rateBps !== undefined) changes.rateBps = input.rateBps;
  if (input.active !== undefined) changes.active = input.active;
  if (input.note !== undefined) changes.note = input.note;

  try {
    const updated = await CommissionRule.findByIdAndUpdate(
      ruleId,
      { $set: changes },
      { returnDocument: "after", runValidators: true },
    );
    if (!updated) throw notFound("Commission rule not found");
    await recordAudit({
      actorId: actor.id,
      action: "commission_rule.updated",
      targetType: "CommissionRule",
      targetId: ruleId,
      metadata: {
        before: { rateBps: before.rateBps, active: before.active },
        after: { rateBps: updated.rateBps, active: updated.active },
      },
      ip: meta.ip,
      requestId: meta.requestId,
    });
    return toCommissionRuleResponse(updated);
  } catch (error) {
    // turning a rule back on while another one is active for the same target
    if (isDuplicateKeyError(error)) throw conflict(ACTIVE_RULE_EXISTS);
    throw error;
  }
};
