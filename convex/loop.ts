import { ConvexError, v } from "convex/values";
import type { FunctionReference } from "convex/server";
import { internalMutation } from "./_generated/server";
import { canTransitionNegotiation, canTransitionOpportunity } from "./lib/businessLogic";
import { appendEvent, scheduleAgent } from "./lib/eventing";
import { negotiationStatus, opportunityStatus } from "./lib/validators";
import { internal } from "./_generated/api";

function invalid(message: string): never {
  throw new ConvexError({ code: "INVALID_STATE", message });
}

const eventArgs = {
  actor: v.string(),
  agentRunId: v.optional(v.id("agentRuns")),
  approvalId: v.optional(v.id("approvals")),
  type: v.string(),
  payload: v.any(),
  summary: v.string(),
};

export const transitionOpportunity = internalMutation({
  args: { opportunityId: v.id("opportunities"), to: opportunityStatus, ...eventArgs },
  handler: async (ctx, args) => {
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) throw new ConvexError({ code: "NOT_FOUND", message: "Opportunity not found" });
    if (opportunity.status === args.to) return opportunity._id;
    if (!canTransitionOpportunity(opportunity.status, args.to)) invalid(`Illegal opportunity transition ${opportunity.status} -> ${args.to}`);
    if (["planned", "pending_approval", "approved", "executing", "evaluating", "won", "verified"].includes(args.to)) {
      const plan = await ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).first();
      if (!plan) invalid("A negotiation plan is required for this transition");
    }
    if (args.to === "approved") {
      const approved = await ctx.db.query("approvals").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).collect();
      if (!approved.some((approval) => approval.status === "approved")) invalid("A granted approval is required");
    }
    if (args.to === "executing") {
      const active = (await ctx.db.query("negotiations").withIndex("by_vendor", (q) => q.eq("vendorId", opportunity.vendorId)).collect()).filter((negotiation) => !["accepted", "declined", "no_response"].includes(negotiation.status));
      if (active.length > 1) throw new ConvexError({ code: "CONFLICT", message: "Only one active negotiation is allowed per vendor" });
    }
    if (args.to === "verified") {
      const records = await ctx.db.query("savingsRecords").withIndex("by_vendor", (q) => q.eq("vendorId", opportunity.vendorId)).collect();
      if (!records.some((record) => record.status === "verified")) invalid("Verified savings are required");
    }
    await ctx.db.patch(opportunity._id, {
      status: args.to,
      stalledCause: args.to === "stalled" ? String(args.payload.cause ?? "unknown") : undefined,
      errorInfo: args.to === "error" ? { agent: String(args.payload.agent ?? "unknown"), message: String(args.payload.error ?? "Agent failed"), retriable: Boolean(args.payload.retriable) } : undefined,
    });
    await appendEvent(ctx, {
      type: args.type,
      actor: args.actor,
      opportunityId: opportunity._id,
      vendorId: opportunity.vendorId,
      approvalId: args.approvalId,
      agentRunId: args.agentRunId,
      payload: args.payload,
      summary: args.summary,
    });
    return opportunity._id;
  },
});

export const transitionNegotiation = internalMutation({
  args: { negotiationId: v.id("negotiations"), to: negotiationStatus, ...eventArgs },
  handler: async (ctx, args) => {
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) throw new ConvexError({ code: "NOT_FOUND", message: "Negotiation not found" });
    if (negotiation.status === args.to) return negotiation._id;
    if (!canTransitionNegotiation(negotiation.status, args.to)) invalid(`Illegal negotiation transition ${negotiation.status} -> ${args.to}`);
    if (args.to === "vendor_replied") {
      const messageId = typeof args.payload.messageId === "string" ? ctx.db.normalizeId("negotiationMessages", args.payload.messageId) : null;
      const message = messageId ? await ctx.db.get(messageId) : null;
      if (!message || !("negotiationId" in message) || message.negotiationId !== negotiation._id) invalid("An inbound message is required");
    }
    await ctx.db.patch(negotiation._id, { status: args.to });
    await appendEvent(ctx, { type: args.type, actor: args.actor, opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: negotiation.vendorId, approvalId: args.approvalId, agentRunId: args.agentRunId, payload: args.payload, summary: args.summary });
    return negotiation._id;
  },
});

export const transitionGrantApproval = internalMutation({
  args: {
    approvalId: v.id("approvals"), actor: v.string(), agentRunId: v.optional(v.id("agentRuns")),
    decidedBy: v.optional(v.id("users")), finalDraft: v.optional(v.object({ subject: v.string(), body: v.string() })),
    editDiff: v.optional(v.string()), edited: v.boolean(),
  },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) throw new ConvexError({ code: "NOT_FOUND", message: "Approval not found" });
    if (approval.status !== "pending" && !(approval.status === "approved" && approval.route === "auto")) throw new ConvexError({ code: "INVALID_STATE", message: "Approval is no longer pending" });
    if (approval.expiresAt && approval.expiresAt <= Date.now()) throw new ConvexError({ code: "INVALID_STATE", message: "Approval has expired" });
    if (approval.action === "accept_offer" && (!args.decidedBy || approval.route === "auto" || args.actor.startsWith("agent:"))) invalid("Binding acceptance requires a human approver");
    const plans = await ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", approval.opportunityId)).collect();
    const latestPlan = [...plans].sort((a, b) => b.revision - a.revision)[0];
    if (!latestPlan || latestPlan._creationTime > approval._creationTime) throw new ConvexError({ code: "CONFLICT", message: "The negotiation plan was revised after this approval was requested" });
    const finalDraft = args.finalDraft ?? approval.finalDraft ?? approval.draft;
    if (approval.status === "pending") await ctx.db.patch(approval._id, { status: "approved", finalDraft, editDiff: args.editDiff, decidedBy: args.decidedBy ?? "auto", decidedAt: Date.now() });
    const opportunity = await ctx.db.get(approval.opportunityId);
    if (!opportunity) throw new ConvexError({ code: "NOT_FOUND", message: "Opportunity not found" });
    if (approval.action === "send_opening" && opportunity.status === "pending_approval") await ctx.db.patch(opportunity._id, { status: "approved" });
    if (approval.negotiationId) {
      const negotiation = await ctx.db.get(approval.negotiationId);
      if (!negotiation) throw new ConvexError({ code: "NOT_FOUND", message: "Negotiation not found" });
      const target = approval.action === "send_counter" ? "countering" : approval.action === "accept_offer" ? "accepting" : approval.action === "send_decline" ? "declining" : "evaluating";
      if (negotiation.status !== target) {
        if (!canTransitionNegotiation(negotiation.status, target)) invalid(`Cannot grant ${approval.action} while negotiation is ${negotiation.status}`);
        await ctx.db.patch(negotiation._id, { status: target });
      }
    }
    await appendEvent(ctx, { type: "approval.granted", actor: args.actor, opportunityId: opportunity._id, negotiationId: approval.negotiationId, vendorId: opportunity.vendorId, approvalId: approval._id, agentRunId: args.agentRunId, payload: { approvalId: approval._id, edited: args.edited }, summary: `Approved ${approval.action.replaceAll("_", " ")}.` });
    return approval._id;
  },
});

export const transitionRejectApproval = internalMutation({
  args: {
    approvalId: v.id("approvals"), decidedBy: v.id("users"),
    reason: v.object({ code: v.union(v.literal("bad_timing"), v.literal("wrong_target"), v.literal("keep_both"), v.literal("data_wrong"), v.literal("other")), text: v.optional(v.string()) }),
    suppressDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) throw new ConvexError({ code: "NOT_FOUND", message: "Approval not found" });
    if (approval.status !== "pending") throw new ConvexError({ code: "INVALID_STATE", message: "Approval is no longer pending" });
    const opportunity = await ctx.db.get(approval.opportunityId);
    if (!opportunity) throw new ConvexError({ code: "NOT_FOUND", message: "Opportunity not found" });
    await ctx.db.patch(approval._id, { status: "rejected", rejectReason: args.reason, decidedBy: args.decidedBy, decidedAt: Date.now() });
    if (opportunity.status === "pending_approval") await ctx.db.patch(opportunity._id, { status: "rejected", suppressedUntil: args.suppressDays ? Date.now() + args.suppressDays * 86_400_000 : opportunity.suppressedUntil });
    await appendEvent(ctx, { type: "approval.rejected", actor: `user:${args.decidedBy}`, opportunityId: opportunity._id, negotiationId: approval.negotiationId, vendorId: opportunity.vendorId, approvalId: approval._id, payload: { approvalId: approval._id, reason: args.reason }, summary: `Rejected ${approval.action.replaceAll("_", " ")}: ${args.reason.code.replaceAll("_", " ")}.` });
    return approval._id;
  },
});

export const transitionInbound = internalMutation({
  args: { messageId: v.id("negotiationMessages"), actor: v.string() },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.direction !== "inbound") throw new ConvexError({ code: "NOT_FOUND", message: "Inbound message not found" });
    const negotiation = await ctx.db.get(message.negotiationId);
    if (!negotiation) throw new ConvexError({ code: "NOT_FOUND", message: "Negotiation not found" });
    const opportunity = await ctx.db.get(negotiation.opportunityId);
    if (!opportunity) throw new ConvexError({ code: "NOT_FOUND", message: "Opportunity not found" });
    if (["accepted", "declined", "no_response"].includes(negotiation.status)) {
      await ctx.db.patch(message._id, { needsHumanTriage: true });
      await appendEvent(ctx, { type: "email.received_after_close", actor: args.actor, opportunityId: opportunity._id, negotiationId: negotiation._id, vendorId: negotiation.vendorId, payload: { messageId: message._id, from: message.fromEmail }, summary: `Stored a vendor reply received after the negotiation closed for human triage.` });
      return { terminal: true };
    }
    if (negotiation.status !== "awaiting_vendor") invalid(`Cannot receive vendor reply while negotiation is ${negotiation.status}`);
    await ctx.db.patch(negotiation._id, { status: "vendor_replied", lastInboundAt: message.sentAt });
    if (opportunity.status === "executing") await ctx.db.patch(opportunity._id, { status: "evaluating" });
    await appendEvent(ctx, { type: "email.received", actor: args.actor, opportunityId: opportunity._id, negotiationId: negotiation._id, vendorId: negotiation.vendorId, payload: { messageId: message._id, from: message.fromEmail }, summary: `Received a reply from ${message.fromEmail}.` });
    return { terminal: false };
  },
});

export const transitionAfterOutbound = internalMutation({
  args: { messageId: v.id("negotiationMessages"), resendId: v.string(), providerMessageId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.direction !== "outbound" || !message.approvalId) throw new ConvexError({ code: "NOT_FOUND", message: "Outbound message not found" });
    const approval = await ctx.db.get(message.approvalId);
    const negotiation = await ctx.db.get(message.negotiationId);
    if (!approval || !negotiation) throw new ConvexError({ code: "NOT_FOUND", message: "Outbound context not found" });
    const opportunity = await ctx.db.get(negotiation.opportunityId);
    const vendor = await ctx.db.get(negotiation.vendorId);
    if (!opportunity || !vendor) throw new ConvexError({ code: "NOT_FOUND", message: "Outbound scope not found" });
    await ctx.db.patch(message._id, { resendId: args.resendId, blockedByPause: false });
    if (message.kind === "opening") {
      if (negotiation.status !== "draft") invalid("Opening send requires a draft negotiation");
      await ctx.db.patch(negotiation._id, { status: "awaiting_vendor", lastOutboundAt: message.sentAt, zeroThreadUrl: `${process.env.ZERO_INBOX_URL ?? "https://app.zero.xyz"}/search?q=${encodeURIComponent(message.messageId)}` });
      if (opportunity.status !== "approved") invalid("Opening send requires an approved opportunity");
      await ctx.db.patch(opportunity._id, { status: "executing" });
    } else if (message.kind === "counter") {
      if (negotiation.status !== "countering") invalid("Counter send requires countering state");
      await ctx.db.patch(negotiation._id, { status: "awaiting_vendor", lastOutboundAt: message.sentAt, counterCount: (negotiation.counterCount ?? 0) + 1 });
      if (opportunity.status === "evaluating") await ctx.db.patch(opportunity._id, { status: "executing" });
    } else if (message.kind === "follow_up") {
      if (negotiation.status !== "following_up" && negotiation.status !== "stalled") invalid("Follow-up send requires following_up or stalled state");
      await ctx.db.patch(negotiation._id, { status: "awaiting_vendor", lastOutboundAt: message.sentAt, followUpCount: (negotiation.followUpCount ?? 0) + 1 });
      if (opportunity.status === "stalled") await ctx.db.patch(opportunity._id, { status: "executing", stalledCause: undefined });
    } else if (message.kind === "acceptance") {
      if (negotiation.status !== "accepting") invalid("Acceptance send requires accepting state");
      await ctx.db.patch(negotiation._id, { status: "accepted", lastOutboundAt: message.sentAt, closedOutcome: "accepted" });
      if (opportunity.status !== "evaluating") invalid("Acceptance requires evaluating opportunity state");
      await ctx.db.patch(opportunity._id, { status: "won" });
    } else if (message.kind === "decline") {
      if (negotiation.status !== "declining") invalid("Decline send requires declining state");
      await ctx.db.patch(negotiation._id, { status: "declined", lastOutboundAt: message.sentAt, closedOutcome: "declined" });
      if (opportunity.status === "evaluating") await ctx.db.patch(opportunity._id, { status: "closed_lost" });
    } else {
      if (negotiation.status === "evaluating") await ctx.db.patch(negotiation._id, { status: "awaiting_vendor", lastOutboundAt: message.sentAt });
      if (opportunity.status === "evaluating") await ctx.db.patch(opportunity._id, { status: "executing" });
    }
    await appendEvent(ctx, { type: "email.sent", actor: "agent:execution", opportunityId: opportunity._id, negotiationId: negotiation._id, vendorId: vendor._id, approvalId: approval._id, payload: { messageId: message._id, kind: message.kind }, summary: `Sent ${message.kind?.replaceAll("_", " ") ?? "negotiation"} email to ${vendor.name}.` });
    if (message.kind === "acceptance" || message.kind === "decline") await appendEvent(ctx, { type: "negotiation.closed", actor: "agent:execution", opportunityId: opportunity._id, negotiationId: negotiation._id, vendorId: vendor._id, approvalId: approval._id, payload: { outcome: message.kind === "acceptance" ? "accepted" : "declined" }, summary: `Closed ${vendor.name} negotiation as ${message.kind === "acceptance" ? "accepted" : "declined"}.` });
    const appSettings = await ctx.db.query("settings").first();
    if (appSettings?.demoMode && vendor.contactEmail?.endsWith("@vendor-sim.vendrloop.dev") && !["acceptance", "decline"].includes(message.kind ?? "")) {
      const actions = internal as unknown as Record<string, { run: FunctionReference<"action", "internal"> }>;
      const delayMs = (20 + [...String(negotiation._id)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 21) * 1_000;
      await scheduleAgent(ctx, { agent: "vendor_simulator", trigger: "email.sent", action: actions["agents/simulator"]!.run, args: { negotiationId: negotiation._id }, opportunityId: opportunity._id, negotiationId: negotiation._id, vendorId: vendor._id, inputRefs: [String(message._id)], delayMs });
    }
    return message._id;
  },
});

export const transitionExpireApproval = internalMutation({
  args: { approvalId: v.id("approvals") },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval || approval.status !== "pending" || !approval.expiresAt || approval.expiresAt > Date.now()) return false;
    const opportunity = await ctx.db.get(approval.opportunityId);
    if (!opportunity) return false;
    await ctx.db.patch(approval._id, { status: "expired", decidedAt: Date.now() });
    if (opportunity.status === "pending_approval") await ctx.db.patch(opportunity._id, { status: "stalled", stalledCause: "approval_expired" });
    await appendEvent(ctx, { type: "approval.expired", actor: "system:cron", opportunityId: opportunity._id, negotiationId: approval.negotiationId, vendorId: opportunity.vendorId, approvalId: approval._id, payload: { approvalId: approval._id }, summary: `Approval expired after the configured review window.` });
    return true;
  },
});

export const transitionBounce = internalMutation({
  args: { messageId: v.id("negotiationMessages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message) return false;
    const negotiation = await ctx.db.get(message.negotiationId);
    if (!negotiation || ["accepted", "declined", "no_response"].includes(negotiation.status)) return false;
    const opportunity = await ctx.db.get(negotiation.opportunityId);
    const vendor = await ctx.db.get(negotiation.vendorId);
    if (vendor) await ctx.db.patch(vendor._id, { emailStatus: "bounced" });
    await ctx.db.patch(negotiation._id, { status: "stalled" });
    if (opportunity && ["executing", "evaluating"].includes(opportunity.status)) await ctx.db.patch(opportunity._id, { status: "stalled", stalledCause: "bounce" });
    await appendEvent(ctx, { type: "email.bounced", actor: "webhook", opportunityId: opportunity?._id, negotiationId: negotiation._id, vendorId: negotiation.vendorId, payload: { messageId: message._id }, summary: `Vendor email bounced; negotiation stalled.` });
    return true;
  },
});

export const transitionDismissOpportunity = internalMutation({
  args: { opportunityId: v.id("opportunities"), userId: v.id("users"), reason: v.string(), suppressDays: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) throw new ConvexError({ code: "NOT_FOUND", message: "Opportunity not found" });
    if (["executing", "evaluating", "won", "verified", "closed_lost"].includes(opportunity.status)) invalid(`Cannot dismiss an opportunity in ${opportunity.status}`);
    if (opportunity.status === "rejected") return opportunity._id;
    await ctx.db.patch(opportunity._id, { status: "rejected", suppressedUntil: args.suppressDays ? Date.now() + args.suppressDays * 86_400_000 : opportunity.suppressedUntil });
    await appendEvent(ctx, { type: "opportunity.dismissed", actor: `user:${args.userId}`, opportunityId: opportunity._id, vendorId: opportunity.vendorId, payload: { reason: args.reason }, summary: `Dismissed opportunity: ${args.reason}.` });
    return opportunity._id;
  },
});

export const transitionRetryOpportunity = internalMutation({
  args: { opportunityId: v.id("opportunities"), userId: v.id("users") },
  handler: async (ctx, args) => {
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) throw new ConvexError({ code: "NOT_FOUND", message: "Opportunity not found" });
    if (opportunity.status !== "error" || !opportunity.errorInfo?.retriable) invalid("Only retriable error opportunities can be retried");
    await ctx.db.patch(opportunity._id, { status: "planning", errorInfo: undefined });
    await appendEvent(ctx, { type: "opportunity.retry", actor: `user:${args.userId}`, opportunityId: opportunity._id, vendorId: opportunity.vendorId, payload: { agent: opportunity.errorInfo.agent }, summary: `Retried ${opportunity.errorInfo.agent.replaceAll("_", " ")} for this opportunity.` });
    return opportunity._id;
  },
});

export const transitionCloseNegotiation = internalMutation({
  args: { negotiationId: v.id("negotiations"), userId: v.id("users"), outcome: v.union(v.literal("no_response"), v.literal("cancelled")) },
  handler: async (ctx, args) => {
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) throw new ConvexError({ code: "NOT_FOUND", message: "Negotiation not found" });
    if (["accepted", "declined", "no_response"].includes(negotiation.status)) invalid("Negotiation is already closed");
    const opportunity = await ctx.db.get(negotiation.opportunityId);
    await ctx.db.patch(negotiation._id, { status: args.outcome === "no_response" ? "no_response" : "declined", closedOutcome: args.outcome });
    if (opportunity && !["verified", "closed_lost"].includes(opportunity.status)) await ctx.db.patch(opportunity._id, { status: "closed_lost" });
    await appendEvent(ctx, { type: "negotiation.closed", actor: `user:${args.userId}`, opportunityId: opportunity?._id, negotiationId: negotiation._id, vendorId: negotiation.vendorId, payload: { outcome: args.outcome }, summary: `Closed negotiation as ${args.outcome.replaceAll("_", " ")}.` });
    return negotiation._id;
  },
});
