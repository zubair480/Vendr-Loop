import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation } from "./_generated/server";
import { requireAdmin } from "./lib/authz";
import { appendEvent, scheduleAgent } from "./lib/eventing";

export const forceSimulatorReply = mutation({
  args: { negotiationId: v.id("negotiations") },
  handler: async (ctx, args) => {
    const user = await requireAdmin(ctx);
    const settings = await ctx.db.query("settings").first();
    if (!settings?.demoMode) throw new Error("Vendor simulator is available only in demo mode");
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) throw new Error("Negotiation not found");
    const agentRunId = await scheduleAgent(ctx, { agent: "vendor_simulator", trigger: "demo.force", action: internal["agents/simulator"].run, args: { negotiationId: negotiation._id }, opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: negotiation.vendorId, inputRefs: [String(negotiation._id)] });
    await appendEvent(ctx, { type: "simulator.forced", actor: `user:${user._id}`, opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: negotiation.vendorId, agentRunId, payload: {}, summary: "Forced a demo vendor reply." });
    return { ok: true };
  },
});

export const reset = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireAdmin(ctx);
    const settings = await ctx.db.query("settings").first();
    if (!settings?.demoMode) throw new Error("Demo reset is disabled");
    const tables = ["vendors", "contracts", "invoices", "usageSnapshots", "rawImports", "opportunities", "researchBriefs", "negotiationPlans", "approvals", "negotiations", "negotiationMessages", "savingsRecords", "playbooks", "playbookVersions", "learnings", "agentRuns", "events", "notifications"] as const;
    for (const table of tables) for (const document of await ctx.db.query(table).collect()) await ctx.db.delete(document._id);
    await ctx.scheduler.runAfter(0, internal.demoActions.reseed, { ownerEmail: user.email });
    return { ok: true };
  },
});
