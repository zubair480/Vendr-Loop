"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { executeAgent } from "../lib/agentRuntime";
import { researchBriefSchema } from "../lib/agentSchemas";
import { MODELS } from "../lib/models";
import { generateStructured } from "../lib/providers/akash";

const SYSTEM = `You are a SaaS market researcher for a procurement team. Using general market knowledge and the organization's own negotiation history provided, produce the requested research brief JSON. Every price or discount figure is an estimate: pricingBasis and basis are benchmark_estimate unless directly from provided own history. Alternatives must be real operating products in the same category; never invent products or exact quotes. Leverage points must be specific to the vendor and contract. risks lists concrete failure modes. sourcesNote states how much to trust the estimates.`;

const alternativesByCategory: Record<string, Array<{ name: string; indicativePricingUsd: number }>> = {
  communication: [{ name: "Microsoft Teams", indicativePricingUsd: 72 }, { name: "Google Meet", indicativePricingUsd: 72 }],
  productivity: [{ name: "Notion", indicativePricingUsd: 120 }, { name: "Atlassian Confluence", indicativePricingUsd: 69 }],
  crm: [{ name: "HubSpot Sales Hub", indicativePricingUsd: 1080 }, { name: "Pipedrive", indicativePricingUsd: 300 }],
  observability: [{ name: "New Relic", indicativePricingUsd: 1188 }, { name: "Grafana Cloud", indicativePricingUsd: 228 }],
  design: [{ name: "Canva", indicativePricingUsd: 120 }, { name: "Adobe Creative Cloud", indicativePricingUsd: 1079.88 }],
};

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), opportunityId: v.id("opportunities") },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId, agent: "market_research", maxAttempts: 3, backoffMs: 60_000,
    actionRef: internal["agents/marketResearch"].run, actionArgs: args,
    run: async () => {
      const input = await ctx.runQuery(internal.agentData.marketResearchInput, args);
      if (input.opportunity.status === "detected") await ctx.runMutation(internal.loop.transitionOpportunity, { opportunityId: input.opportunity._id, to: "planning", actor: "agent:market_research", agentRunId: args.agentRunId, type: "opportunity.planning", payload: {}, summary: `Started planning for ${input.vendor.name}.` });
      const fixtures = alternativesByCategory[input.vendor.category] ?? [];
      const mockResult = {
        alternatives: fixtures.slice(0, 4).map((item) => ({ ...item, pricingBasis: "benchmark_estimate" as const, switchingCost: "medium" as const, note: "Indicative annual per-user benchmark; confirm during evaluation." })),
        benchmarkRange: { lowPctDiscount: 8, highPctDiscount: 20, basis: "benchmark_estimate" as const },
        leveragePoints: [`$${input.opportunity.estimatedAnnualSavingsUsd} identified annual impact`, `${input.vendor.annualizedSpend} annualized incumbent spend`, input.contract?.renewalDeadline ? `Notice deadline ${input.contract.renewalDeadline}` : "Contract terms available for negotiation"],
        risks: ["Indicative benchmarks are not live quotes", "Switching costs may reduce leverage"],
        sourcesNote: "All external figures are benchmark estimates; organization history is labeled separately.",
      };
      const result = await generateStructured({ model: MODELS.REASONING, schema: researchBriefSchema, system: SYSTEM, prompt: JSON.stringify(input), maxTokens: 2_000, mockResult });
      const briefId = await ctx.runMutation(internal.agentData.saveResearchBrief, { ...args, ...result.data });
      return { outputRefs: [briefId], model: result.model, promptTokens: result.promptTokens, completionTokens: result.completionTokens };
    },
  }),
});
