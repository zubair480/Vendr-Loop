"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { executeAgent } from "../lib/agentRuntime";
import { routeApproval, type ApprovalAction } from "../lib/businessLogic";

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), opportunityId: v.id("opportunities"), negotiationId: v.optional(v.id("negotiations")), messageId: v.optional(v.id("negotiationMessages")) },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId, agent: "approval", maxAttempts: 3, backoffMs: 30_000,
    actionRef: internal["agents/approval"].run, actionArgs: args,
    run: async () => {
      const input = await ctx.runQuery(internal.agentData.approvalInput, args);
      const recommendation = input.message?.evaluation?.recommendation;
      if (recommendation === "escalate" || input.message?.evaluation?.classification === "out_of_office" || input.message?.evaluation?.classification === "unrelated") {
        return { outputRefs: [] };
      }
      const action: ApprovalAction = recommendation === "accept" ? "accept_offer" : recommendation === "counter" ? "send_counter" : recommendation === "decline" ? "send_decline" : recommendation === "reply_info" ? "send_info_reply" : "send_opening";
      const draft = input.message?.evaluation?.draftReply ?? input.plan?.openingEmail;
      if (!draft) throw new Error("Approval requires a complete email draft");
      const route = routeApproval({ action, estimatedAnnualImpactUsd: input.opportunity.estimatedAnnualSavingsUsd, confidence: input.opportunity.confidence, autoApproveThreshold: input.settings.autoApproveThreshold, pauseAll: input.settings.pauseAll });
      const approvalId = await ctx.runMutation(internal.agentData.createApproval, { agentRunId: args.agentRunId, opportunityId: input.opportunity._id, negotiationId: input.negotiation?._id, action, route, draft, economics: { estimatedAnnualImpactUsd: input.opportunity.estimatedAnnualSavingsUsd, confidence: input.opportunity.confidence } });
      if (action === "send_opening" && input.opportunity.status === "planned") {
        await ctx.runMutation(internal.loop.transitionOpportunity, { opportunityId: input.opportunity._id, to: "pending_approval", actor: "agent:approval", agentRunId: args.agentRunId, approvalId, type: "opportunity.pending_approval", payload: { approvalId }, summary: `${input.vendor?.name ?? "Vendor"} plan is awaiting approval.` });
      }
      if (route === "auto") {
        await ctx.runMutation(internal.loop.transitionGrantApproval, { approvalId, actor: "agent:approval", agentRunId: args.agentRunId, edited: false });
      } else {
        await ctx.scheduler.runAfter(0, internal["agents/approvalNotification"].run, { approvalId });
      }
      return { outputRefs: [approvalId] };
    },
  }),
});
