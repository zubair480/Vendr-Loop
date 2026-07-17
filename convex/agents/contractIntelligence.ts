"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { executeAgent } from "../lib/agentRuntime";
import { contractExtractionSchema } from "../lib/agentSchemas";
import { MODELS } from "../lib/models";
import { generateStructured } from "../lib/providers/akash";

const SYSTEM = `You are a contracts analyst. Extract terms from the SaaS agreement text provided. Return JSON exactly matching the schema in the user message. For every field give value (null if truly absent), confidence 0-1, and sourceQuote (verbatim <=200 chars from the document supporting the value; null if value is null). Dates in ISO 8601. Money in USD numbers without symbols. noticeWindowDays converts any notice period to days. Do not guess. In keyClauses list up to 5 clauses a procurement negotiator must know, each with a one-sentence plain-English summary and buyer-side risk rating.`;

function truncateDocument(text: string): string {
  if (text.length <= 60_000) return text;
  return `${text.slice(0, 30_000)}\n\n[DOCUMENT MIDDLE OMITTED]\n\n${text.slice(-30_000)}`;
}

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), contractId: v.id("contracts") },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId,
    agent: "contract_intelligence",
    maxAttempts: 2,
    backoffMs: 60_000,
    actionRef: internal["agents/contractIntelligence"].run,
    actionArgs: args,
    run: async () => {
      const { contract, vendor } = await ctx.runQuery(internal.agentData.contractInput, args);
      if (contract.rawText.trim().length < 200) {
        await ctx.runMutation(internal.agentData.markContractParseFailed, { ...args, reason: "no_text" });
        return { outputRefs: [contract._id] };
      }
      const nilString = { value: null, confidence: 0, sourceQuote: null };
      const nilNumber = { value: null, confidence: 0, sourceQuote: null };
      const result = await generateStructured({
        model: MODELS.REASONING,
        schema: contractExtractionSchema,
        system: SYSTEM,
        prompt: JSON.stringify({ vendorHint: vendor?.name ?? null, schema: "contractExtraction", contractText: truncateDocument(contract.rawText) }),
        maxTokens: 2_500,
        mockResult: {
          vendorName: { value: vendor?.name ?? null, confidence: vendor ? 0.95 : 0, sourceQuote: null },
          acvUsd: nilNumber, startDate: nilString, endDate: nilString,
          autoRenew: { value: null, confidence: 0, sourceQuote: null },
          noticeWindowDays: nilNumber, seats: nilNumber, pricePerSeatUsd: nilNumber, escalatorPct: nilNumber,
          paymentTerms: nilString, cancellationClause: nilString,
          keyClauses: { value: [], confidence: 0, sourceQuote: null },
        },
      });
      const contractId = await ctx.runMutation(internal.agentData.saveContractExtraction, { ...args, extraction: result.data });
      return { outputRefs: [contractId], model: result.model, promptTokens: result.promptTokens, completionTokens: result.completionTokens };
    },
  }),
});
