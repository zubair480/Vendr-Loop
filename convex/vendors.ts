import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { currentUser, fail, requireAdmin, requireApprover } from "./lib/authz";
import { normalizeVendorName, roundMoney } from "./lib/businessLogic";
import { appendEvent } from "./lib/eventing";
import { vendorCategory } from "./lib/validators";

export const list = query({
  args: { status: v.optional(v.union(v.literal("active"), v.literal("archived"))), category: v.optional(vendorCategory), search: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const rows = args.status ? await ctx.db.query("vendors").withIndex("by_status", (q) => q.eq("status", args.status!)).collect() : args.category ? await ctx.db.query("vendors").withIndex("by_category", (q) => q.eq("category", args.category!)).collect() : await ctx.db.query("vendors").collect();
    const normalizedSearch = args.search ? normalizeVendorName(args.search) : null;
    const visible = rows.filter((vendor) => !vendor.mergedIntoId && (!args.category || vendor.category === args.category) && (!normalizedSearch || vendor.normalizedName.includes(normalizedSearch)));
    const enriched = await Promise.all(visible.map(async (vendor) => {
      const [opportunities, usage, contracts] = await Promise.all([
        ctx.db.query("opportunities").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect(),
        ctx.db.query("usageSnapshots").withIndex("by_vendor_date", (q) => q.eq("vendorId", vendor._id)).order("desc").first(),
        ctx.db.query("contracts").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect(),
      ]);
      const currentContract = contracts.find((contract) => contract.isCurrent);
      return { _id: vendor._id, name: vendor.name, category: vendor.category, annualizedSpend: vendor.annualizedSpend, contactEmail: vendor.contactEmail, emailStatus: vendor.emailStatus ?? "ok", activeOpportunityCount: opportunities.filter((opportunity) => !["verified", "rejected", "closed_lost", "dismissed_low_value"].includes(opportunity.status)).length, utilizationPct: usage && usage.totalSeats > 0 ? roundMoney((usage.activeSeats30d / usage.totalSeats) * 100) : null, renewalDeadline: currentContract?.renewalDeadline ?? null, needsReview: vendor.needsReview ?? false };
    }));
    return enriched.sort((a, b) => b.annualizedSpend - a.annualizedSpend);
  },
});

export const detail = query({
  args: { vendorId: v.id("vendors") },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const vendor = await ctx.db.get(args.vendorId);
    if (!vendor || vendor.mergedIntoId) fail("NOT_FOUND", "Vendor not found");
    const [invoices, usage, contracts, opportunities, negotiations, playbook] = await Promise.all([
      ctx.db.query("invoices").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).order("desc").take(12),
      ctx.db.query("usageSnapshots").withIndex("by_vendor_date", (q) => q.eq("vendorId", vendor._id)).order("desc").take(6),
      ctx.db.query("contracts").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect(),
      ctx.db.query("opportunities").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect(),
      ctx.db.query("negotiations").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect(),
      ctx.db.query("playbooks").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).unique(),
    ]);
    const version = playbook?.currentVersionId ? await ctx.db.get(playbook.currentVersionId) : null;
    return { ...vendor, invoices, usage, currentContract: contracts.find((contract) => contract.isCurrent) ?? null, opportunities, negotiations, playbookSummary: { version: version?.version ?? 0, ruleCount: version?.rules.filter((rule) => rule.active).length ?? 0, calibration: playbook?.estimateCalibration ?? 1 } };
  },
});

export const update = mutation({
  args: { vendorId: v.id("vendors"), contactName: v.optional(v.string()), contactEmail: v.optional(v.string()), category: v.optional(vendorCategory) },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const vendor = await ctx.db.get(args.vendorId);
    if (!vendor || vendor.mergedIntoId) fail("NOT_FOUND", "Vendor not found");
    if (args.contactEmail !== undefined && args.contactEmail !== "" && !/^\S+@\S+\.\S+$/.test(args.contactEmail)) fail("VALIDATION", "contactEmail must be a valid email");
    await ctx.db.patch(vendor._id, { contactName: args.contactName?.trim(), contactEmail: args.contactEmail?.trim().toLowerCase(), category: args.category, emailStatus: args.contactEmail !== undefined ? "ok" : vendor.emailStatus });
    await appendEvent(ctx, { type: "vendor.updated", actor: `user:${user._id}`, vendorId: vendor._id, payload: {}, summary: `Updated ${vendor.name}.` });
    return { ok: true };
  },
});

export const merge = mutation({
  args: { fromVendorId: v.id("vendors"), intoVendorId: v.id("vendors") },
  handler: async (ctx, args) => {
    const user = await requireAdmin(ctx);
    if (args.fromVendorId === args.intoVendorId) fail("VALIDATION", "A vendor cannot be merged into itself");
    const from = await ctx.db.get(args.fromVendorId);
    const into = await ctx.db.get(args.intoVendorId);
    if (!from || !into || from.mergedIntoId || into.mergedIntoId) fail("NOT_FOUND", "Vendor not found");
    for (const invoice of await ctx.db.query("invoices").withIndex("by_vendor", (q) => q.eq("vendorId", from._id)).collect()) await ctx.db.patch(invoice._id, { vendorId: into._id });
    for (const usage of await ctx.db.query("usageSnapshots").withIndex("by_vendor_date", (q) => q.eq("vendorId", from._id)).collect()) await ctx.db.patch(usage._id, { vendorId: into._id });
    for (const contract of await ctx.db.query("contracts").withIndex("by_vendor", (q) => q.eq("vendorId", from._id)).collect()) await ctx.db.patch(contract._id, { vendorId: into._id });
    for (const opportunity of await ctx.db.query("opportunities").withIndex("by_vendor", (q) => q.eq("vendorId", from._id)).collect()) await ctx.db.patch(opportunity._id, { vendorId: into._id });
    await ctx.db.patch(from._id, { mergedIntoId: into._id, status: "archived" });
    await ctx.db.patch(into._id, { annualizedSpend: roundMoney(into.annualizedSpend + from.annualizedSpend) });
    await appendEvent(ctx, { type: "vendor.merged", actor: `user:${user._id}`, vendorId: into._id, payload: { fromVendorId: from._id }, summary: `Merged ${from.name} into ${into.name}.` });
    return { ok: true };
  },
});
