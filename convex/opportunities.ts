import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { currentUser, fail, requireApprover } from "./lib/authz";
import { opportunityType } from "./lib/validators";

export const list = query({
  args: { status: v.optional(v.array(v.string())), vendorId: v.optional(v.id("vendors")), type: v.optional(opportunityType) },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const rows = args.vendorId ? await ctx.db.query("opportunities").withIndex("by_vendor", (q) => q.eq("vendorId", args.vendorId!)).collect() : args.type ? await ctx.db.query("opportunities").withIndex("by_status").collect() : await ctx.db.query("opportunities").collect();
    const filtered = rows.filter((row) => (!args.status || args.status.includes(row.status)) && (!args.type || row.type === args.type));
    const enriched = await Promise.all(filtered.map(async (row) => ({ _id: row._id, vendorName: (await ctx.db.get(row.vendorId))?.name ?? "Unknown vendor", vendorId: row.vendorId, type: row.type, status: row.status, estimatedAnnualSavingsUsd: row.estimatedAnnualSavingsUsd, confidence: row.confidence, _creationTime: row._creationTime })));
    return enriched.sort((a, b) => b.estimatedAnnualSavingsUsd - a.estimatedAnnualSavingsUsd);
  },
});

export const detail = query({
  args: { opportunityId: v.id("opportunities") },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) fail("NOT_FOUND", "Opportunity not found");
    const [researchBrief, plans, approvals, negotiation, events] = await Promise.all([
      ctx.db.query("researchBriefs").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).unique(),
      ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).collect(),
      ctx.db.query("approvals").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).collect(),
      ctx.db.query("negotiations").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).unique(),
      ctx.db.query("events").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).order("desc").collect(),
    ]);
    return { ...opportunity, researchBrief, plan: [...plans].sort((a, b) => b.revision - a.revision)[0] ?? null, approvals, negotiationId: negotiation?._id ?? null, events };
  },
});

export const dismiss = mutation({
  args: { opportunityId: v.id("opportunities"), reason: v.string(), suppressDays: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) fail("NOT_FOUND", "Opportunity not found");
    if (["executing", "evaluating", "won"].includes(opportunity.status)) fail("INVALID_STATE", "Active or won opportunities cannot be dismissed");
    if (!args.reason.trim() || (args.suppressDays !== undefined && (!Number.isInteger(args.suppressDays) || args.suppressDays < 1 || args.suppressDays > 3650))) fail("VALIDATION", "A reason and valid suppression period are required");
    await ctx.scheduler.runAfter(0, internal.loop.transitionDismissOpportunity, { opportunityId: opportunity._id, userId: user._id, reason: args.reason.trim(), suppressDays: args.suppressDays });
    return { ok: true };
  },
});

export const retry = mutation({
  args: { opportunityId: v.id("opportunities") },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) fail("NOT_FOUND", "Opportunity not found");
    if (opportunity.status !== "error") fail("INVALID_STATE", "Only error opportunities can be retried");
    await ctx.scheduler.runAfter(0, internal.loop.transitionRetryOpportunity, { opportunityId: opportunity._id, userId: user._id });
    return { ok: true };
  },
});
