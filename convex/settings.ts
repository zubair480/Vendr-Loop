import type { FunctionReference } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { currentUser, fail, requireAdmin } from "./lib/authz";
import { appendEvent, scheduleAgent } from "./lib/eventing";

const patchValidator = v.object({
  autoApproveThreshold: v.optional(v.number()), minOpportunityValue: v.optional(v.number()), followUpDays: v.optional(v.number()),
  maxFollowUps: v.optional(v.number()), approvalExpiryDays: v.optional(v.number()), renewalRadarDays: v.optional(v.number()),
  pauseAll: v.optional(v.boolean()), demoMode: v.optional(v.boolean()), orgName: v.optional(v.string()), orgHeadcount: v.optional(v.number()),
  orgIndustry: v.optional(v.string()), emailTone: v.optional(v.string()), signatureBlock: v.optional(v.string()), approverEmails: v.optional(v.array(v.string())),
});

export const get = query({
  args: {},
  handler: async (ctx) => {
    await currentUser(ctx);
    return await ctx.db.query("settings").first();
  },
});

export const update = mutation({
  args: { patch: patchValidator },
  handler: async (ctx, args) => {
    const user = await requireAdmin(ctx);
    const current = await ctx.db.query("settings").first();
    if (!current) fail("NOT_FOUND", "Settings are not initialized");
    const numericRanges: Record<string, [number, number]> = {
      autoApproveThreshold: [0, 100_000], minOpportunityValue: [0, 100_000], followUpDays: [1, 30],
      maxFollowUps: [0, 10], approvalExpiryDays: [1, 30], renewalRadarDays: [1, 365], orgHeadcount: [1, 1_000_000],
    };
    for (const [key, [minimum, maximum]] of Object.entries(numericRanges)) {
      const value = args.patch[key as keyof typeof args.patch];
      if (typeof value === "number" && (!Number.isFinite(value) || value < minimum || value > maximum)) fail("VALIDATION", `${key} must be between ${minimum} and ${maximum}`);
    }
    if (args.patch.approverEmails?.some((email) => !/^\S+@\S+\.\S+$/.test(email))) fail("VALIDATION", "approverEmails contains an invalid email");
    await ctx.db.patch(current._id, args.patch);
    if (args.patch.pauseAll !== undefined && args.patch.pauseAll !== current.pauseAll) {
      await appendEvent(ctx, { type: args.patch.pauseAll ? "system.paused" : "system.resumed", actor: `user:${user._id}`, payload: {}, summary: args.patch.pauseAll ? "Paused all outbound email." : "Resumed outbound email." });
      if (!args.patch.pauseAll) {
        const blocked = (await ctx.db.query("negotiationMessages").collect()).filter((message) => message.direction === "outbound" && message.blockedByPause && message.approvalId);
        const actions = internal as unknown as Record<string, { run: FunctionReference<"action", "internal"> }>;
        for (const message of blocked) {
          const negotiation = await ctx.db.get(message.negotiationId);
          if (!negotiation || negotiation.paused) continue;
          await scheduleAgent(ctx, { agent: "execution", trigger: "system.resumed", action: actions["agents/execution"]!.run, args: { approvalId: message.approvalId }, opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: negotiation.vendorId, inputRefs: [String(message._id)] });
        }
      }
    }
    return { ok: true };
  },
});
