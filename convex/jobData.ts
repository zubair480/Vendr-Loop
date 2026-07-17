import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { appendEvent } from "./lib/eventing";
import { isRenewalWindow, renewalDeadline } from "./lib/businessLogic";

export const cadence = internalQuery({
  args: { agent: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const settings = await ctx.db.query("settings").first();
    if (!settings) return null;
    const lastRun = args.agent ? await ctx.db.query("agentRuns").withIndex("by_agent", (q) => q.eq("agent", args.agent!)).order("desc").first() : null;
    return { settings, lastRunAt: lastRun?._creationTime ?? 0 };
  },
});

export const analysisVendors = internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query("vendors").withIndex("by_status", (q) => q.eq("status", "active")).collect()).filter((vendor) => !vendor.mergedIntoId),
});

export const renewalContracts = internalQuery({
  args: {},
  handler: async (ctx) => ({ settings: await ctx.db.query("settings").first(), contracts: await ctx.db.query("contracts").collect() }),
});

export const updateRenewalWindow = internalMutation({
  args: { contractId: v.id("contracts"), deadline: v.optional(v.string()), inWindow: v.boolean() },
  handler: async (ctx, args) => {
    const contract = await ctx.db.get(args.contractId);
    if (!contract) return false;
    const entered = args.inWindow && !contract.renewalWindow;
    await ctx.db.patch(contract._id, { renewalDeadline: args.deadline, renewalWindow: args.inWindow });
    if (entered && args.deadline) await appendEvent(ctx, { type: "renewal.window_entered", actor: "system:cron", vendorId: contract.vendorId, payload: { contractId: contract._id, deadline: args.deadline }, summary: `${contract.fileName} entered its renewal window.` });
    return entered;
  },
});

export const followUps = internalQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await ctx.db.query("settings").first();
    if (!settings) return { settings: null, negotiations: [] };
    const negotiations = await ctx.db.query("negotiations").withIndex("by_status", (q) => q.eq("status", "awaiting_vendor")).collect();
    return { settings, negotiations: negotiations.filter((negotiation) => (negotiation.lastOutboundAt ?? negotiation._creationTime) + settings.followUpDays * 86_400_000 <= Date.now()) };
  },
});

export const approvedOpening = internalQuery({
  args: { negotiationId: v.id("negotiations") },
  handler: async (ctx, args) => {
    const approvals = await ctx.db.query("approvals").withIndex("by_negotiation", (q) => q.eq("negotiationId", args.negotiationId)).collect();
    if (approvals.length > 0) return approvals.find((approval) => approval.action === "send_opening" && approval.status === "approved") ?? null;
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) return null;
    const opportunityApprovals = await ctx.db.query("approvals").withIndex("by_opportunity", (q) => q.eq("opportunityId", negotiation.opportunityId)).collect();
    return opportunityApprovals.find((approval) => approval.action === "send_opening" && approval.status === "approved") ?? null;
  },
});

export const expiringApprovals = internalQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await ctx.db.query("settings").first();
    const pending = await ctx.db.query("approvals").withIndex("by_status", (q) => q.eq("status", "pending")).collect();
    return { settings, approvals: pending.filter((approval) => approval.expiresAt != null && approval.expiresAt <= Date.now()) };
  },
});

export const opportunity = internalQuery({
  args: { opportunityId: v.id("opportunities") },
  handler: async (ctx, args) => await ctx.db.get(args.opportunityId),
});

export const sweepState = internalQuery({
  args: { type: v.string() },
  handler: async (ctx, args) => {
    const settings = await ctx.db.query("settings").first();
    const last = await ctx.db.query("events").withIndex("by_type", (q) => q.eq("type", args.type)).order("desc").first();
    return { settings, lastAt: last?.at ?? 0 };
  },
});

export const recordSweep = internalMutation({
  args: { type: v.string(), summary: v.string() },
  handler: async (ctx, args) => await appendEvent(ctx, { type: args.type, actor: "system:cron", payload: {}, summary: args.summary }),
});

export const recomputeContract = internalMutation({
  args: { contractId: v.id("contracts") },
  handler: async (ctx, args) => {
    const contract = await ctx.db.get(args.contractId);
    const settings = await ctx.db.query("settings").first();
    if (!contract || !settings || !contract.extraction?.endDate.value || contract.extraction.noticeWindowDays.value == null) return false;
    const deadline = renewalDeadline(contract.extraction.endDate.value, contract.extraction.noticeWindowDays.value) ?? undefined;
    const inWindow = isRenewalWindow(deadline, settings.renewalRadarDays);
    const entered = inWindow && !contract.renewalWindow;
    await ctx.db.patch(contract._id, { renewalDeadline: deadline, renewalWindow: inWindow });
    if (entered && deadline) await appendEvent(ctx, { type: "renewal.window_entered", actor: "system:cron", vendorId: contract.vendorId, payload: { contractId: contract._id, deadline }, summary: `${contract.fileName} entered its renewal window.` });
    return entered;
  },
});
