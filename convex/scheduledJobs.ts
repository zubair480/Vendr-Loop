"use node";

import { internal } from "./_generated/api";
import type { FunctionReference } from "convex/server";
import { internalAction, type ActionCtx } from "./_generated/server";

async function due(ctx: ActionCtx, agent: string, productionMs: number, demoMs: number) {
  const state = await ctx.runQuery(internal.jobData.cadence, { agent });
  if (!state) return null;
  const interval = state.settings.demoMode ? demoMs : productionMs;
  return Date.now() - state.lastRunAt >= interval ? state.settings : null;
}

async function sweepDue(ctx: ActionCtx, type: string, productionMs: number, demoMs: number) {
  const state = await ctx.runQuery(internal.jobData.sweepState, { type });
  if (!state.settings) return false;
  return Date.now() - state.lastAt >= (state.settings.demoMode ? demoMs : productionMs);
}

async function schedule(ctx: ActionCtx, agent: string, trigger: string, action: FunctionReference<"action", "internal">, args: Record<string, unknown>, scope: { opportunityId?: string; negotiationId?: string; vendorId?: string } = {}) {
  const agentRunId = await ctx.runMutation(internal.agents.createRun, { agent, trigger, ...scope, inputRefs: Object.values(scope) });
  await ctx.scheduler.runAfter(0, action, { agentRunId, ...args });
  return agentRunId;
}

export const spendDiscovery = internalAction({
  args: {},
  handler: async (ctx) => {
    if (!await due(ctx, "spend_discovery", 6 * 60 * 60_000, 60_000)) return 0;
    await schedule(ctx, "spend_discovery", "cron", internal["agents/spendDiscovery"].run, {});
    return 1;
  },
});

export const usageAnalysis = internalAction({
  args: {},
  handler: async (ctx) => {
    if (!await due(ctx, "usage_analysis", 6 * 60 * 60_000, 90_000)) return 0;
    const vendors = await ctx.runQuery(internal.jobData.analysisVendors, {});
    for (const vendor of vendors) await schedule(ctx, "usage_analysis", "cron", internal["agents/usageAnalysis"].run, { vendorId: vendor._id }, { vendorId: vendor._id });
    return vendors.length;
  },
});

export const renewalRadar = internalAction({
  args: {},
  handler: async (ctx) => {
    if (!await sweepDue(ctx, "system.sweep.renewal_radar", 24 * 60 * 60_000, 120_000)) return 0;
    const last = await ctx.runQuery(internal.jobData.renewalContracts, {});
    for (const contract of last.contracts) await ctx.runMutation(internal.jobData.recomputeContract, { contractId: contract._id });
    await ctx.runMutation(internal.jobData.recordSweep, { type: "system.sweep.renewal_radar", summary: "Completed renewal radar sweep." });
    return last.contracts.length;
  },
});

export const followUpSweep = internalAction({
  args: {},
  handler: async (ctx) => {
    const cadence = await ctx.runQuery(internal.jobData.sweepState, { type: "system.sweep.follow_up" });
    if (!cadence.settings || Date.now() - cadence.lastAt < (cadence.settings.demoMode ? 60_000 : 60 * 60_000)) return 0;
    const state = await ctx.runQuery(internal.jobData.followUps, {});
    if (!state.settings) return 0;
    let processed = 0;
    for (const negotiation of state.negotiations) {
      const opportunity = await ctx.runQuery(internal.jobData.opportunity, { opportunityId: negotiation.opportunityId });
      if (!opportunity) continue;
      if ((negotiation.followUpCount ?? 0) >= state.settings.maxFollowUps) {
        await ctx.runMutation(internal.loop.transitionNegotiation, { negotiationId: negotiation._id, to: "stalled", actor: "system:cron", type: "negotiation.stalled", payload: { cause: "max_follow_ups" }, summary: `Negotiation stalled after maximum follow-ups.` });
        if (opportunity.status === "executing") await ctx.runMutation(internal.loop.transitionOpportunity, { opportunityId: opportunity._id, to: "stalled", actor: "system:cron", type: "opportunity.stalled", payload: { cause: "max_follow_ups" }, summary: `Opportunity stalled after maximum follow-ups.` });
      } else {
        const approval = await ctx.runQuery(internal.jobData.approvedOpening, { negotiationId: negotiation._id });
        if (!approval) continue;
        await ctx.runMutation(internal.loop.transitionNegotiation, { negotiationId: negotiation._id, to: "following_up", actor: "system:cron", type: "negotiation.following_up", payload: { followUp: (negotiation.followUpCount ?? 0) + 1 }, summary: `Scheduled follow-up ${(negotiation.followUpCount ?? 0) + 1}.` });
        await schedule(ctx, "execution", "cron:follow_up", internal["agents/execution"].run, { approvalId: approval._id, kind: "follow_up" }, { opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: negotiation.vendorId });
      }
      processed += 1;
    }
    await ctx.runMutation(internal.jobData.recordSweep, { type: "system.sweep.follow_up", summary: "Completed negotiation follow-up sweep." });
    return processed;
  },
});

export const approvalExpirySweep = internalAction({
  args: {},
  handler: async (ctx) => {
    const cadence = await ctx.runQuery(internal.jobData.sweepState, { type: "system.sweep.approval_expiry" });
    if (!cadence.settings || cadence.settings.demoMode || Date.now() - cadence.lastAt < 24 * 60 * 60_000) return 0;
    const state = await ctx.runQuery(internal.jobData.expiringApprovals, {});
    if (!state.settings || state.settings.demoMode) return 0;
    for (const approval of state.approvals) await ctx.runMutation(internal.loop.transitionExpireApproval, { approvalId: approval._id });
    await ctx.runMutation(internal.jobData.recordSweep, { type: "system.sweep.approval_expiry", summary: "Completed approval expiry sweep." });
    return state.approvals.length;
  },
});
