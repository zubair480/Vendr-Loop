"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { executeAgent } from "../lib/agentRuntime";
import { simulatorReplySchema } from "../lib/agentSchemas";
import { MODELS } from "../lib/models";
import { generateStructured } from "../lib/providers/akash";

const PERSONAS: Record<string, { personaName: string; flexibilityPct: number; style: "friendly" | "formal" | "tough"; concessionSteps: number }> = {
  zoom: { personaName: "Priya", flexibilityPct: 18, style: "friendly", concessionSteps: 2 },
  datadog: { personaName: "Marcus", flexibilityPct: 16, style: "tough", concessionSteps: 3 },
};

export const run = internalAction({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.id("negotiations") },
  handler: async (ctx, args) => executeAgent(ctx, {
    agentRunId: args.agentRunId, agent: "vendor_simulator", maxAttempts: 2, backoffMs: 30_000,
    actionRef: internal["agents/simulator"].run, actionArgs: args,
    run: async () => {
      const input = await ctx.runQuery(internal.agentData.simulatorInput, args);
      if (!input.settings.demoMode || !input.vendor?.contactEmail?.endsWith("@vendor-sim.vendrloop.dev")) throw new Error("Vendor simulator is disabled for this negotiation");
      const persona = PERSONAS[input.vendor.normalizedName] ?? { personaName: input.vendor.contactName ?? "Account Executive", flexibilityPct: 12, style: "formal" as const, concessionSteps: 2 };
      const system = `You are ${persona.personaName}, an account executive at ${input.vendor.name}. Reply to the customer's latest email. You may concede up to ${persona.flexibilityPct}% total in about ${persona.concessionSteps} steps and ask for value in return. Style: ${persona.style}. Write only the email body, <=150 words, human voice, sign as ${persona.personaName}. Never mention AI or simulation. Return JSON {"body":string}.`;
      const previousInbound = input.thread.filter((message: { direction: string }) => message.direction === "inbound").length;
      const discount = Math.min(persona.flexibilityPct, previousInbound === 0 ? Math.ceil(persona.flexibilityPct * 0.67) : persona.flexibilityPct);
      const result = await generateStructured({ model: MODELS.REASONING, schema: simulatorReplySchema, system, prompt: JSON.stringify({ thread: input.thread }), maxTokens: 600, mockResult: { body: `Thanks for reaching out. We can offer ${discount}% off with an annual commitment${discount === persona.flexibilityPct ? " and hold the per-seat price for 24 months" : ""}. If that structure works, I can send the revised order form.\n\n${persona.personaName}` } });
      const inboundId = await ctx.runMutation(internal.messages.insertInbound, { negotiationId: input.negotiation._id, fromEmail: input.vendor.contactEmail, toEmail: process.env.NEGOTIATION_FROM ?? "deals@vendrloop.dev", subject: `Re: ${input.thread.at(-1)?.subject ?? input.vendor.name}`, body: result.data.body, messageId: `<sim-${crypto.randomUUID()}@vendor-sim.vendrloop.dev>`, inReplyTo: input.thread.at(-1)?.messageId, sentAt: Date.now(), actor: "agent:vendor_simulator" });
      await ctx.runMutation(internal.loop.transitionInbound, { messageId: inboundId, actor: "agent:vendor_simulator" });
      return { outputRefs: [inboundId], model: result.model, promptTokens: result.promptTokens, completionTokens: result.completionTokens };
    },
  }),
});
