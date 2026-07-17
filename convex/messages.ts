import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

function error(code: "NOT_FOUND" | "INVALID_STATE" | "CONFLICT" | "PAUSED", message: string): never {
  throw new ConvexError({ code, message });
}

export const prepareSend = internalMutation({
  args: { agentRunId: v.id("agentRuns"), approvalId: v.id("approvals"), forceKind: v.optional(v.literal("follow_up")) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.agentRunId);
    const approval = await ctx.db.get(args.approvalId);
    if (!run || run.agent !== "execution" || !approval) error("NOT_FOUND", "Execution context not found");
    if (approval.status !== "approved" || !approval.finalDraft) error("INVALID_STATE", "A current granted approval with a final draft is required");
    const opportunity = await ctx.db.get(approval.opportunityId);
    if (!opportunity) error("NOT_FOUND", "Opportunity not found");
    const vendor = await ctx.db.get(opportunity.vendorId);
    if (!vendor?.contactEmail || vendor.emailStatus === "bounced") error("INVALID_STATE", "Vendor contact is missing or bounced");
    const settings = await ctx.db.query("settings").first();
    if (!settings) error("NOT_FOUND", "Settings not initialized");
    const plans = await ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).collect();
    const plan = [...plans].sort((a, b) => b.revision - a.revision)[0];
    if (!plan || plan._creationTime > approval._creationTime) error("CONFLICT", "The approved plan is stale");

    let negotiation = approval.negotiationId ? await ctx.db.get(approval.negotiationId) : await ctx.db.query("negotiations").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).unique();
    if (!negotiation) {
      const active = (await ctx.db.query("negotiations").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect()).filter((row) => !["accepted", "declined", "no_response"].includes(row.status));
      if (active.length > 0) error("CONFLICT", "An active negotiation already exists for this vendor");
      const negotiationId = await ctx.db.insert("negotiations", { opportunityId: opportunity._id, vendorId: vendor._id, status: "draft", planId: plan._id, paused: false, followUpCount: 0, counterCount: 0 });
      negotiation = (await ctx.db.get(negotiationId))!;
      await ctx.db.patch(approval._id, { negotiationId });
    }
    if (negotiation.paused || settings.pauseAll) {
      const kind = args.forceKind ?? (approval.action === "send_opening" ? "opening" : approval.action === "send_counter" ? "counter" : approval.action === "accept_offer" ? "acceptance" : approval.action === "send_decline" ? "decline" : "info_reply");
      const rfcMessageId = `<${approval._id}-${kind}-${negotiation.followUpCount ?? 0}@vendrloop.dev>`;
      let pending = await ctx.db.query("negotiationMessages").withIndex("by_messageId", (q) => q.eq("messageId", rfcMessageId)).unique();
      if (!pending) {
        const pendingId = await ctx.db.insert("negotiationMessages", { negotiationId: negotiation._id, direction: "outbound", kind, subject: approval.finalDraft.subject, body: approval.finalDraft.body, fromEmail: process.env.NEGOTIATION_FROM ?? "deals@vendrloop.dev", toEmail: vendor.contactEmail, messageId: rfcMessageId, approvalId: approval._id, sentAt: Date.now(), blockedByPause: true });
        pending = (await ctx.db.get(pendingId))!;
      }
      return { blocked: true, completed: false, messageId: pending._id };
    }
    const kind = args.forceKind ?? (approval.action === "send_opening" ? "opening" : approval.action === "send_counter" ? "counter" : approval.action === "accept_offer" ? "acceptance" : approval.action === "send_decline" ? "decline" : "info_reply");
    const suffix = kind === "follow_up" ? `followup-${(negotiation.followUpCount ?? 0) + 1}` : kind;
    const rfcMessageId = `<${approval._id}-${suffix}@vendrloop.dev>`;
    const existing = await ctx.db.query("negotiationMessages").withIndex("by_messageId", (q) => q.eq("messageId", rfcMessageId)).unique();
    if (existing?.resendId) return { blocked: false, completed: true, messageId: existing._id };
    const prior = await ctx.db.query("negotiationMessages").withIndex("by_negotiation", (q) => q.eq("negotiationId", negotiation!._id)).order("desc").first();
    const draft = kind === "follow_up" ? plan.followUpEmail : approval.finalDraft;
    const messageId = existing?._id ?? await ctx.db.insert("negotiationMessages", {
      negotiationId: negotiation._id,
      direction: "outbound",
      kind,
      subject: draft.subject,
      body: draft.body,
      fromEmail: process.env.NEGOTIATION_FROM ?? "deals@vendrloop.dev",
      toEmail: vendor.contactEmail,
      messageId: rfcMessageId,
      inReplyTo: prior?.messageId,
      approvalId: approval._id,
      sentAt: Date.now(),
      blockedByPause: false,
    });
    return {
      blocked: false,
      completed: false,
      messageId,
      rfcMessageId,
      negotiationId: negotiation._id,
      vendorName: vendor.name,
      to: vendor.contactEmail,
      subject: draft.subject,
      body: draft.body,
      inReplyTo: prior?.messageId,
    };
  },
});

export const insertInbound = internalMutation({
  args: {
    negotiationId: v.id("negotiations"), fromEmail: v.string(), toEmail: v.string(), subject: v.string(), body: v.string(),
    messageId: v.string(), inReplyTo: v.optional(v.string()), sentAt: v.number(), actor: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("negotiationMessages").withIndex("by_messageId", (q) => q.eq("messageId", args.messageId)).unique();
    if (existing) return existing._id;
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) error("NOT_FOUND", "Negotiation not found");
    return await ctx.db.insert("negotiationMessages", {
      negotiationId: negotiation._id,
      direction: "inbound",
      kind: "vendor_reply",
      subject: args.subject,
      body: args.body,
      fromEmail: args.fromEmail,
      toEmail: args.toEmail,
      messageId: args.messageId,
      inReplyTo: args.inReplyTo,
      sentAt: args.sentAt,
    });
  },
});

export const resolveInboundThread = internalQuery({
  args: { references: v.array(v.string()) },
  handler: async (ctx, args) => {
    for (const reference of args.references) {
      const message = await ctx.db.query("negotiationMessages").withIndex("by_messageId", (q) => q.eq("messageId", reference)).unique();
      if (message) return message.negotiationId;
    }
    return null;
  },
});

export const getByResendId = internalQuery({
  args: { resendId: v.string() },
  handler: async (ctx, args) => {
    const messages = await ctx.db.query("negotiationMessages").collect();
    return messages.find((message) => message.resendId === args.resendId) ?? null;
  },
});
