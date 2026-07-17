import type { FunctionReference } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { currentUser, fail, requireApprover } from "./lib/authz";
import { appendEvent, scheduleAgent } from "./lib/eventing";

const terminal = new Set(["accepted", "declined", "no_response"]);

export const list = query({
  args: { status: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const rows = await ctx.db.query("negotiations").collect();
    const filtered = rows.filter((row) => !args.status || args.status.includes(row.status));
    return await Promise.all(filtered.map(async (negotiation) => {
      const vendor = await ctx.db.get(negotiation.vendorId);
      const savings = await ctx.db.query("savingsRecords").withIndex("by_vendor", (q) => q.eq("vendorId", negotiation.vendorId)).first();
      return { _id: negotiation._id, vendorName: vendor?.name ?? "Unknown vendor", status: negotiation.status, lastInboundAt: negotiation.lastInboundAt, lastOutboundAt: negotiation.lastOutboundAt, followUpCount: negotiation.followUpCount ?? 0, paused: negotiation.paused, projectedSavings: savings?.projectedAnnualSavingsUsd };
    }));
  },
});

export const thread = query({
  args: { negotiationId: v.id("negotiations") },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) fail("NOT_FOUND", "Negotiation not found");
    const [messages, plan] = await Promise.all([
      ctx.db.query("negotiationMessages").withIndex("by_negotiation", (q) => q.eq("negotiationId", negotiation._id)).order("asc").collect(),
      ctx.db.get(negotiation.planId),
    ]);
    return { ...negotiation, messages, planSummary: plan ? { objective: plan.objective, targetOutcome: plan.targetOutcome, walkAway: plan.walkAway, tactics: plan.tactics } : null, zeroThreadUrl: negotiation.zeroThreadUrl ?? null };
  },
});

export const pause = mutation({
  args: { negotiationId: v.id("negotiations"), paused: v.boolean() },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) fail("NOT_FOUND", "Negotiation not found");
    if (terminal.has(negotiation.status)) fail("INVALID_STATE", "Closed negotiations cannot be paused");
    await ctx.db.patch(negotiation._id, { paused: args.paused });
    await appendEvent(ctx, { type: args.paused ? "negotiation.paused" : "negotiation.resumed", actor: `user:${user._id}`, opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: negotiation.vendorId, payload: {}, summary: `${args.paused ? "Paused" : "Resumed"} negotiation.` });
    if (!args.paused) {
      const blocked = (await ctx.db.query("negotiationMessages").withIndex("by_negotiation", (q) => q.eq("negotiationId", negotiation._id)).collect()).find((message) => message.blockedByPause && message.approvalId);
      if (blocked?.approvalId) {
        const actions = internal as unknown as Record<string, { run: FunctionReference<"action", "internal"> }>;
        await scheduleAgent(ctx, { agent: "execution", trigger: "negotiation.resumed", action: actions["agents/execution"]!.run, args: { approvalId: blocked.approvalId }, opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: negotiation.vendorId, inputRefs: [String(blocked._id)] });
      }
    }
    return { ok: true };
  },
});

export const nudge = mutation({
  args: { negotiationId: v.id("negotiations") },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) fail("NOT_FOUND", "Negotiation not found");
    if (negotiation.status !== "stalled") fail("INVALID_STATE", "Only stalled negotiations can be nudged");
    const approvals = await ctx.db.query("approvals").withIndex("by_opportunity", (q) => q.eq("opportunityId", negotiation.opportunityId)).collect();
    const approval = approvals.find((row) => row.action === "send_opening" && row.status === "approved");
    if (!approval) fail("INVALID_STATE", "The opening approval is required for a nudge");
    const actions = internal as unknown as Record<string, { run: FunctionReference<"action", "internal"> }>;
    await scheduleAgent(ctx, { agent: "execution", trigger: `user:${user._id}:nudge`, action: actions["agents/execution"]!.run, args: { approvalId: approval._id, kind: "follow_up" }, opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: negotiation.vendorId, inputRefs: [String(approval._id)] });
    return { ok: true };
  },
});

export const close = mutation({
  args: { negotiationId: v.id("negotiations"), outcome: v.union(v.literal("no_response"), v.literal("cancelled")) },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) fail("NOT_FOUND", "Negotiation not found");
    if (terminal.has(negotiation.status)) fail("INVALID_STATE", "Negotiation is already closed");
    await ctx.scheduler.runAfter(0, internal.loop.transitionCloseNegotiation, { ...args, userId: user._id });
    return { ok: true };
  },
});
