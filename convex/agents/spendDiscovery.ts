"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { executeAgent } from "../lib/agentRuntime";
import { normalizeVendorName } from "../lib/businessLogic";
import { vendorMatchSchema } from "../lib/agentSchemas";
import { MODELS } from "../lib/models";
import { generateStructured } from "../lib/providers/akash";

const SYSTEM = `You normalize SaaS vendor names. Given a list of raw billing descriptors and a list of known vendors {id, name, aliases}, return JSON {"matches":[{"raw": string, "vendorId": string|null, "canonicalName": string, "category": one of ["communication","devtools","observability","design","crm","productivity","cloud","security","hr","finance","other"], "confidence": number 0-1}]}. Match to a known vendor only if you are confident it is the same company. If no match, vendorId is null and canonicalName is the proper company name. Never invent vendors. Confidence below 0.7 must return vendorId null.`;

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), importId: v.optional(v.id("rawImports")) },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId,
    agent: "spend_discovery",
    maxAttempts: 3,
    backoffMs: 30_000,
    actionRef: internal["agents/spendDiscovery"].run,
    actionArgs: args,
    run: async () => {
      const input = await ctx.runQuery(internal.agentData.spendDiscoveryInput, args);
      const knownNormalized = new Set(input.vendors.map((vendor: { normalizedName: string }) => vendor.normalizedName));
      const unresolved: string[] = [...new Set<string>(input.imports.flatMap((rawImport: { rows: Array<{ status: string; data: Record<string, unknown> }> }) => rawImport.rows
        .filter((row) => row.status === "pending")
        .map((row) => String(row.data.vendor ?? "").trim())
        .filter((name) => name && !knownNormalized.has(normalizeVendorName(name)))))]
        .slice(0, 50);
      let matches: Array<{ raw: string; vendorId: string | null; canonicalName: string; category: "communication" | "devtools" | "observability" | "design" | "crm" | "productivity" | "cloud" | "security" | "hr" | "finance" | "other"; confidence: number }> = [];
      let model: string | undefined;
      let promptTokens = 0;
      let completionTokens = 0;
      if (unresolved.length > 0) {
        const result = await generateStructured({
          model: MODELS.FAST,
          schema: vendorMatchSchema,
          system: SYSTEM,
          prompt: JSON.stringify({ rawNames: unresolved, knownVendors: input.vendors.map((vendor: { _id: string; name: string; normalizedName: string }) => ({ id: vendor._id, name: vendor.name, aliases: [vendor.normalizedName] })) }),
          maxTokens: 1_000,
          mockResult: { matches: unresolved.map((raw) => ({ raw, vendorId: null, canonicalName: raw.replace(/\b(inc|llc|ltd)\b\.?/gi, "").trim(), category: "other" as const, confidence: 0.65 })) },
        });
        matches = result.data.matches.map((match) => match.confidence < 0.7 ? { ...match, vendorId: null } : match);
        model = result.model;
        promptTokens = result.promptTokens;
        completionTokens = result.completionTokens;
      }
      const outputRefs: string[] = [];
      for (const rawImport of input.imports) {
        outputRefs.push(...await ctx.runMutation(internal.agentData.processImport, { agentRunId: args.agentRunId, importId: rawImport._id, matches }));
      }
      return { outputRefs, model, promptTokens, completionTokens };
    },
  }),
});
