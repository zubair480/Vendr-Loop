import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { currentUser, fail, requireApprover } from "./lib/authz";

function unifiedDiff(before: { subject: string; body: string }, after: { subject: string; body: string }): string | undefined {
  if (before.subject === after.subject && before.body === after.body) return undefined;
  return [`--- proposed`, `+++ approved`, `-Subject: ${before.subject}`, `+Subject: ${after.subject}`, ...before.body.split("\n").map((line) => `-${line}`), ...after.body.split("\n").map((line) => `+${line}`)].join("\n");
}

export const pendingCount = query({
  args: {},
  handler: async (ctx) => {
    await currentUser(ctx);
    return (await ctx.db.query("approvals").withIndex("by_status", (q) => q.eq("status", "pending")).collect()).length;
  },
});

export const list = query({
  args: { status: v.optional(v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"), v.literal("expired"))) },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const rows = args.status ? await ctx.db.query("approvals").withIndex("by_status", (q) => q.eq("status", args.status!)).collect() : await ctx.db.query("approvals").collect();
    return await Promise.all(rows.map(async (approval) => {
      const opportunity = await ctx.db.get(approval.opportunityId);
      const vendor = opportunity ? await ctx.db.get(opportunity.vendorId) : null;
      const decider = approval.decidedBy && approval.decidedBy !== "auto" ? await ctx.db.get(approval.decidedBy) : null;
      return { _id: approval._id, action: approval.action, route: approval.route, status: approval.status, vendorName: vendor?.name ?? "Unknown vendor", opportunityId: approval.opportunityId, economics: approval.economics, decidedBy: approval.decidedBy === "auto" ? "auto" : decider?.name, decidedAt: approval.decidedAt, _creationTime: approval._creationTime, expiresAt: approval.expiresAt };
    }));
  },
});

export const detail = query({
  args: { approvalId: v.id("approvals") },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) fail("NOT_FOUND", "Approval not found");
    const opportunity = await ctx.db.get(approval.opportunityId);
    if (!opportunity) fail("NOT_FOUND", "Opportunity not found");
    const researchBrief = await ctx.db.query("researchBriefs").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).unique();
    const plans = await ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).collect();
    const thread = approval.negotiationId ? await ctx.db.query("negotiationMessages").withIndex("by_negotiation", (q) => q.eq("negotiationId", approval.negotiationId!)).order("asc").collect() : [];
    return { ...approval, opportunity, researchBrief, plan: [...plans].sort((a, b) => b.revision - a.revision)[0] ?? null, thread, evaluation: [...thread].reverse().find((message) => message.evaluation)?.evaluation ?? null };
  },
});

export const decide = mutation({
  args: {
    approvalId: v.id("approvals"), decision: v.union(v.literal("approve"), v.literal("reject")),
    editedDraft: v.optional(v.object({ subject: v.string(), body: v.string() })),
    rejectReason: v.optional(v.object({ code: v.union(v.literal("bad_timing"), v.literal("wrong_target"), v.literal("keep_both"), v.literal("data_wrong"), v.literal("other")), text: v.optional(v.string()) })),
  },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) fail("NOT_FOUND", "Approval not found");
    if (approval.status !== "pending" || approval.decidedAt) fail("INVALID_STATE", "Approval has already been decided");
    if (approval.expiresAt && approval.expiresAt <= Date.now()) fail("INVALID_STATE", "Approval has expired");
    if (args.decision === "reject" && !args.rejectReason) fail("VALIDATION", "A rejection reason is required");
    if (args.rejectReason?.code === "other" && !args.rejectReason.text?.trim()) fail("VALIDATION", "Text is required for the other rejection reason");
    const plans = await ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", approval.opportunityId)).collect();
    const latest = [...plans].sort((a, b) => b.revision - a.revision)[0];
    if (!latest || latest._creationTime > approval._creationTime) fail("CONFLICT", "The plan changed after this approval was requested");
    const finalDraft = args.editedDraft ?? approval.draft;
    const editDiff = unifiedDiff(approval.draft, finalDraft);
    await ctx.db.patch(approval._id, { decidedAt: Date.now(), decidedBy: user._id, finalDraft, editDiff });
    if (args.decision === "approve") await ctx.scheduler.runAfter(0, internal.loop.transitionGrantApproval, { approvalId: approval._id, actor: `user:${user._id}`, decidedBy: user._id, finalDraft, editDiff, edited: Boolean(editDiff) });
    else await ctx.scheduler.runAfter(0, internal.loop.transitionRejectApproval, { approvalId: approval._id, decidedBy: user._id, reason: args.rejectReason!, suppressDays: args.rejectReason!.code === "keep_both" ? 180 : undefined });
    return { ok: true };
  },
});
