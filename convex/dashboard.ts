import { v } from "convex/values";
import { query } from "./_generated/server";
import { currentUser, fail } from "./lib/authz";
import { roundMoney } from "./lib/businessLogic";

const terminalOpportunity = new Set(["verified", "rejected", "closed_lost", "dismissed_low_value"]);

export const summary = query({
  args: {},
  handler: async (ctx) => {
    await currentUser(ctx);
    const [vendors, contracts, opportunities, approvals, savings, settings] = await Promise.all([
      ctx.db.query("vendors").withIndex("by_status", (q) => q.eq("status", "active")).collect(),
      ctx.db.query("contracts").withIndex("by_renewalWindow", (q) => q.eq("renewalWindow", true)).collect(),
      ctx.db.query("opportunities").collect(),
      ctx.db.query("approvals").withIndex("by_status", (q) => q.eq("status", "pending")).collect(),
      ctx.db.query("savingsRecords").collect(),
      ctx.db.query("settings").first(),
    ]);
    return {
      totalAnnualSpendUsd: roundMoney(vendors.filter((vendor) => !vendor.mergedIntoId).reduce((sum, vendor) => sum + vendor.annualizedSpend, 0)),
      vendorCount: vendors.filter((vendor) => !vendor.mergedIntoId).length,
      renewalsInWindow: contracts.length,
      verifiedAnnualSavingsUsd: roundMoney(savings.filter((record) => record.status === "verified").reduce((sum, record) => sum + (record.verifiedAnnualSavingsUsd ?? 0), 0)),
      projectedAnnualSavingsUsd: roundMoney(savings.reduce((sum, record) => sum + record.projectedAnnualSavingsUsd, 0)),
      activeOpportunities: opportunities.filter((opportunity) => !terminalOpportunity.has(opportunity.status)).length,
      pendingApprovals: approvals.length,
      pauseAll: settings?.pauseAll ?? false,
      demoMode: settings?.demoMode ?? false,
    };
  },
});

const stageStatuses = {
  observe: [] as string[],
  analyze: ["detected"],
  plan: ["planning", "planned"],
  approve: ["pending_approval"],
  execute: ["approved", "executing", "stalled"],
  evaluate: ["evaluating"],
  learn: ["won", "verified"],
} as const;

export const loopState = query({
  args: {},
  handler: async (ctx) => {
    await currentUser(ctx);
    const [opportunities, vendors, lastEvent] = await Promise.all([
      ctx.db.query("opportunities").collect(),
      ctx.db.query("vendors").collect(),
      ctx.db.query("events").withIndex("by_at").order("desc").first(),
    ]);
    const vendorNames = new Map(vendors.map((vendor) => [vendor._id, vendor.name]));
    return {
      stages: Object.entries(stageStatuses).map(([stage, statuses]) => {
        const items = opportunities.filter((opportunity) => (statuses as readonly string[]).includes(opportunity.status)).map((opportunity) => ({ opportunityId: opportunity._id, vendorName: vendorNames.get(opportunity.vendorId) ?? "Unknown vendor", status: opportunity.status }));
        return { stage, count: items.length, items };
      }),
      lastTransitionAt: lastEvent?.at ?? null,
    };
  },
});

export const savingsSeries = query({
  args: { months: v.number() },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    if (!Number.isInteger(args.months) || args.months < 1 || args.months > 24) fail("VALIDATION", "months must be an integer from 1 to 24");
    const rows = await ctx.db.query("savingsRecords").collect();
    const now = new Date();
    return Array.from({ length: args.months }, (_, index) => {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (args.months - index - 1), 1));
      const month = date.toISOString().slice(0, 7);
      const matching = rows.filter((row) => new Date(row._creationTime).toISOString().slice(0, 7) === month);
      return { month, projectedUsd: roundMoney(matching.reduce((sum, row) => sum + row.projectedAnnualSavingsUsd, 0)), verifiedUsd: roundMoney(matching.reduce((sum, row) => sum + (row.verifiedAnnualSavingsUsd ?? 0), 0)) };
    });
  },
});
