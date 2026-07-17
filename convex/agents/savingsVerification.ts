"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { executeAgent } from "../lib/agentRuntime";
import { compareInvoice, roundMoney } from "../lib/businessLogic";
import { normalizedTermsSchema } from "../lib/agentSchemas";
import { MODELS } from "../lib/models";
import { generateStructured } from "../lib/providers/akash";

const SYSTEM = `Convert negotiated SaaS terms into an expected billing amount. Given baseline billing and agreed terms, return JSON {"expectedPerInvoiceUsd":number|null,"period":"monthly"|"quarterly"|"annual","effectiveFrom":string|null,"assumptions":[string]}. Do not perform savings calculations. Show every interpretation assumption; return null when ambiguous.`;

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.id("negotiations") },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId, agent: "savings_verification", maxAttempts: 3, backoffMs: 60_000,
    actionRef: internal["agents/savingsVerification"].run, actionArgs: args,
    run: async () => {
      const input = await ctx.runQuery(internal.agentData.savingsInput, args);
      const acceptedMessage = [...input.messages].reverse().find((message: { kind?: string }) => message.kind === "acceptance");
      const offerMessage = [...input.messages].reverse().find((message: { evaluation?: { extractedOffer?: unknown } }) => message.evaluation?.extractedOffer);
      const offer = offerMessage?.evaluation?.extractedOffer;
      const baselineAnnualUsd = roundMoney(input.vendor?.annualizedSpend ?? input.invoices.slice(-12).reduce((sum: number, invoice: { amountUsd: number }) => sum + invoice.amountUsd, 0));
      const agreedTerms = offer ? JSON.stringify(offer) : acceptedMessage?.body ?? "Accepted vendor terms";
      let expectedAnnual = offer?.priceUsd;
      if (expectedAnnual == null && offer?.discountPct != null) expectedAnnual = roundMoney(baselineAnnualUsd * (1 - offer.discountPct / 100));
      let model: string | undefined;
      let promptTokens = 0;
      let completionTokens = 0;
      let expectedPerInvoiceUsd: number | null;
      let period: "monthly" | "quarterly" | "annual" = "monthly";
      if (expectedAnnual != null) expectedPerInvoiceUsd = roundMoney(expectedAnnual / 12);
      else {
        const result = await generateStructured({ model: MODELS.REASONING, schema: normalizedTermsSchema, system: SYSTEM, prompt: JSON.stringify({ baselineAnnualUsd, agreedTerms }), maxTokens: 600, mockResult: { expectedPerInvoiceUsd: null, period: "monthly", effectiveFrom: null, assumptions: ["Terms are ambiguous"] } });
        expectedPerInvoiceUsd = result.data.expectedPerInvoiceUsd;
        period = result.data.period;
        model = result.model;
        promptTokens = result.promptTokens;
        completionTokens = result.completionTokens;
      }
      const multiplier = period === "annual" ? 1 : period === "quarterly" ? 4 : 12;
      const expectedAnnualUsd = expectedPerInvoiceUsd == null ? null : roundMoney(expectedPerInvoiceUsd * multiplier);
      const projectedAnnualSavingsUsd = expectedAnnualUsd == null ? 0 : roundMoney(Math.max(0, baselineAnnualUsd - expectedAnnualUsd));
      const acceptedAt = acceptedMessage?.sentAt ?? Date.now();
      const postDeal = input.invoices.filter((invoice: { periodStart: string }) => Date.parse(invoice.periodStart) >= acceptedAt);
      let record: Record<string, unknown> = { baselineAnnualUsd, agreedTerms, projectedAnnualSavingsUsd, status: "projected", unverifiable: expectedPerInvoiceUsd == null, expectedPerInvoiceUsd: expectedPerInvoiceUsd ?? undefined, verifyingInvoiceIds: [] };
      if (expectedPerInvoiceUsd != null && postDeal.length > 0) {
        const actual = roundMoney(postDeal.reduce((sum: number, invoice: { amountUsd: number }) => sum + invoice.amountUsd, 0));
        const compared = compareInvoice(expectedPerInvoiceUsd, actual);
        const verifiedAnnual = roundMoney(Math.max(0, baselineAnnualUsd - actual * multiplier));
        record = { ...record, status: compared.status, verifiedAnnualSavingsUsd: verifiedAnnual, variancePct: compared.variancePct, verifyingInvoiceIds: postDeal.map((invoice: { _id: string }) => invoice._id) };
      }
      const savingsId = await ctx.runMutation(internal.agentData.saveSavingsRecord, { ...args, record });
      if (record.status === "verified" && input.opportunity?.status === "won") await ctx.runMutation(internal.loop.transitionOpportunity, { opportunityId: input.opportunity._id, to: "verified", actor: "agent:savings_verification", agentRunId: args.agentRunId, type: "opportunity.verified", payload: { savingsRecordId: savingsId }, summary: `Verified savings for ${input.vendor?.name ?? "vendor"}.` });
      return { outputRefs: [savingsId], model, promptTokens, completionTokens };
    },
  }),
});
