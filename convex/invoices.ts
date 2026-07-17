import type { FunctionReference } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation } from "./_generated/server";
import { fail, requireApprover } from "./lib/authz";
import { appendEvent, scheduleAgent } from "./lib/eventing";

export const addManual = mutation({
  args: { vendorId: v.id("vendors"), amountUsd: v.number(), periodStart: v.string(), periodEnd: v.string(), externalRef: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const vendor = await ctx.db.get(args.vendorId);
    if (!vendor) fail("NOT_FOUND", "Vendor not found");
    if (!(args.amountUsd > 0) || !Number.isFinite(Date.parse(args.periodStart)) || !Number.isFinite(Date.parse(args.periodEnd)) || Date.parse(args.periodEnd) < Date.parse(args.periodStart)) fail("VALIDATION", "Invoice amount and period are invalid");
    const invoiceId = await ctx.db.insert("invoices", { ...args, source: "manual" });
    await appendEvent(ctx, { type: "invoice.created", actor: `user:${user._id}`, vendorId: vendor._id, payload: { invoiceId }, summary: `Added $${args.amountUsd.toLocaleString("en-US")} invoice for ${vendor.name}.` });
    const accepted = (await ctx.db.query("negotiations").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect()).filter((negotiation) => negotiation.status === "accepted");
    const actions = internal as unknown as Record<string, { run: FunctionReference<"action", "internal"> }>;
    for (const negotiation of accepted) await scheduleAgent(ctx, { agent: "savings_verification", trigger: "invoice.created", action: actions["agents/savingsVerification"]!.run, args: { negotiationId: negotiation._id }, opportunityId: negotiation.opportunityId, negotiationId: negotiation._id, vendorId: vendor._id, inputRefs: [String(invoiceId)] });
    return { ok: true, invoiceId };
  },
});
