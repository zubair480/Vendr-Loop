"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { executeAgent } from "../lib/agentRuntime";
import { learningSchema } from "../lib/agentSchemas";
import { MODELS } from "../lib/models";
import { generateStructured } from "../lib/providers/akash";

const SYSTEM = `You maintain negotiation playbooks. Given the complete record of one procurement outcome and current rules, return JSON {"insight":string,"ruleChanges":[{"op":"add"|"modify"|"retire","ruleId":string|null,"text":string,"kind":"tactic"|"constraint"|"calibration"|"suppression","confidence":number,"why":string}]}. Rules must be specific and actionable. Modify a similar existing rule instead of adding a duplicate. Human edits are strong signals: infer the preference. Rejections create a constraint or suppression. Emit at most 3 changes; zero is valid.`;

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.optional(v.id("negotiations")), approvalId: v.optional(v.id("approvals")), trigger: v.union(v.literal("deal_closed"), v.literal("rejection"), v.literal("variance"), v.literal("human_edit"), v.literal("stall")) },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId, agent: "learning", maxAttempts: 2, backoffMs: 120_000,
    actionRef: internal["agents/learning"].run, actionArgs: args,
    run: async () => {
      const input = await ctx.runQuery(internal.agentData.learningInput, args);
      const vendorName = input.vendor?.name ?? "vendor";
      const mockResult = {
        insight: args.trigger === "rejection" ? `${vendorName}: preserve the approver's rejection constraint in future plans.` : `${vendorName}: retain the observed negotiation outcome as vendor-specific evidence.`,
        ruleChanges: args.trigger === "rejection"
          ? [{ op: "add" as const, ruleId: null, text: `Honor the recorded rejection constraint before reopening a ${vendorName} opportunity.`, kind: "suppression" as const, confidence: 0.5, why: "Human rejection is a strong constraint signal." }]
          : [],
      };
      const result = await generateStructured({ model: MODELS.REASONING, schema: learningSchema, system: SYSTEM, prompt: JSON.stringify(input), maxTokens: 1_600, mockResult });
      const saved = await ctx.runMutation(internal.agentData.commitLearning, { agentRunId: args.agentRunId, negotiationId: args.negotiationId, trigger: args.trigger, ...result.data });
      return { outputRefs: [saved.learningId, saved.versionId], model: result.model, promptTokens: result.promptTokens, completionTokens: result.completionTokens };
    },
  }),
});
