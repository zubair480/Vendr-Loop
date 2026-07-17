"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { executeAgent } from "../lib/agentRuntime";
import { sendNegotiationEmail } from "../lib/providers/resend";

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), approvalId: v.id("approvals"), kind: v.optional(v.literal("follow_up")) },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId, agent: "execution", maxAttempts: 5, backoffMs: 15_000,
    actionRef: internal["agents/execution"].run, actionArgs: args,
    run: async () => {
      const prepared = await ctx.runMutation(internal.messages.prepareSend, { agentRunId: args.agentRunId, approvalId: args.approvalId, forceKind: args.kind });
      if (prepared.blocked || prepared.completed) return { outputRefs: [prepared.messageId] };
      const sent = await sendNegotiationEmail({
        to: prepared.to,
        vendorName: prepared.vendorName,
        subject: prepared.subject,
        bodyText: prepared.body,
        threadKey: prepared.negotiationId,
        idempotencyKey: prepared.messageId,
        messageId: prepared.rfcMessageId,
        inReplyTo: prepared.inReplyTo,
        negotiationId: prepared.negotiationId,
        approvalId: args.approvalId,
      });
      await ctx.runMutation(internal.loop.transitionAfterOutbound, { messageId: prepared.messageId, resendId: sent.emailId, providerMessageId: sent.outboundMessageId });
      return { outputRefs: [prepared.messageId] };
    },
  }),
});
