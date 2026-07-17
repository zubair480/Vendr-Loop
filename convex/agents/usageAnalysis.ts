"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { AgentValidationError, executeAgent } from "../lib/agentRuntime";
import { invoiceSlope, roundMoney, unusedSeatMetrics } from "../lib/businessLogic";
import { usageAnalysisSchema } from "../lib/agentSchemas";
import { MODELS } from "../lib/models";
import { generateStructured } from "../lib/providers/akash";

const SYSTEM = `You are a SaaS spend analyst. You receive per-vendor computed metrics that are already correct: never recompute or alter numbers. Decide which opportunities are material and return JSON {"opportunities":[{"type":"unused_seats"|"renewal_negotiation"|"duplicate_tool"|"price_benchmark"|"plan_downgrade","estimatedAnnualSavingsUsd":number,"confidence":number,"evidence":[string],"rationale":string}]}. Use only provided numbers and cite provided record references. Do not duplicate active or suppressed opportunities. renewal_negotiation requires renewalWindow=true. Return an empty list when nothing is material.`;

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), vendorId: v.id("vendors") },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId,
    agent: "usage_analysis",
    maxAttempts: 3,
    backoffMs: 60_000,
    actionRef: internal["agents/usageAnalysis"].run,
    actionArgs: args,
    run: async () => {
      const input = await ctx.runQuery(internal.agentData.usageAnalysisInput, args);
      const candidates: Array<{ type: "unused_seats" | "renewal_negotiation" | "duplicate_tool" | "price_benchmark" | "plan_downgrade"; estimatedAnnualSavingsUsd: number; confidence: number; evidence: string[]; rationale: string; relatedVendorId?: string }> = [];
      const latestUsage = input.usage[0];
      const pricePerSeat = input.contract?.extraction?.pricePerSeatUsd.value;
      if (latestUsage && pricePerSeat != null) {
        const metrics = unusedSeatMetrics(latestUsage.totalSeats, latestUsage.activeSeats30d, pricePerSeat);
        if (metrics.unusedSeatAnnualCostUsd > 0) candidates.push({ type: "unused_seats", estimatedAnnualSavingsUsd: metrics.unusedSeatAnnualCostUsd, confidence: 0.9, evidence: [`Usage ${latestUsage._id}: ${latestUsage.activeSeats30d}/${latestUsage.totalSeats} active`, `Contract ${input.contract._id}: $${pricePerSeat}/seat/mo`], rationale: `${metrics.unusedSeats} unused seats x $${pricePerSeat} x 12 = $${metrics.unusedSeatAnnualCostUsd}` });
      }
      const acv = input.contract?.extraction?.acvUsd.value;
      if (input.contract?.renewalWindow && acv != null) candidates.push({ type: "renewal_negotiation", estimatedAnnualSavingsUsd: roundMoney(acv * 0.1), confidence: 0.82, evidence: [`Contract ${input.contract._id}: renewal deadline ${input.contract.renewalDeadline}`], rationale: `10% deterministic renewal target x $${acv} ACV = $${roundMoney(acv * 0.1)}` });
      const duplicate = [...input.peers].sort((a, b) => a.annualizedSpend - b.annualizedSpend)[0];
      if (duplicate) candidates.push({ type: "duplicate_tool", estimatedAnnualSavingsUsd: Math.min(input.vendor.annualizedSpend, duplicate.annualizedSpend), confidence: 0.7, relatedVendorId: duplicate._id, evidence: [`Vendor ${input.vendor._id} and ${duplicate._id}: category ${input.vendor.category}`], rationale: `Conservative overlap bound is the lower annualized spend.` });
      const slope = invoiceSlope([...input.invoices].reverse().map((invoice: { amountUsd: number }) => invoice.amountUsd));
      if (slope != null && slope > 0) candidates.push({ type: "price_benchmark", estimatedAnnualSavingsUsd: roundMoney(slope * 12), confidence: 0.75, evidence: input.invoices.slice(0, 3).map((invoice: { _id: string; externalRef?: string; amountUsd: number }) => `Invoice ${invoice.externalRef ?? invoice._id}: $${invoice.amountUsd}`), rationale: `$${slope} monthly three-invoice slope x 12 = $${roundMoney(slope * 12)}` });
      const result = await generateStructured({ model: MODELS.REASONING, schema: usageAnalysisSchema, system: SYSTEM, prompt: JSON.stringify({ vendor: input.vendor, candidates, activeOrSuppressed: input.opportunities }), maxTokens: 1_800, mockResult: { opportunities: candidates } });
      const accepted = result.data.opportunities.map((opportunity) => {
        const bound = candidates.find((candidate) => candidate.type === opportunity.type);
        if (!bound || Math.abs(opportunity.estimatedAnnualSavingsUsd - bound.estimatedAnnualSavingsUsd) > Math.max(0.01, bound.estimatedAnnualSavingsUsd * 0.05)) throw new AgentValidationError(`${opportunity.type} savings is outside its deterministic bound`);
        return { ...opportunity, relatedVendorId: bound.relatedVendorId };
      });
      const outputRefs = await ctx.runMutation(internal.agentData.saveOpportunities, { ...args, opportunities: accepted });
      return { outputRefs, model: result.model, promptTokens: result.promptTokens, completionTokens: result.completionTokens };
    },
  }),
});
