import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { currentUser, fail, requireApprover } from "./lib/authz";
import { isRenewalWindow, renewalDeadline } from "./lib/businessLogic";
import { appendEvent } from "./lib/eventing";

export const list = query({
  args: { vendorId: v.optional(v.id("vendors")) },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const contracts = args.vendorId ? await ctx.db.query("contracts").withIndex("by_vendor", (q) => q.eq("vendorId", args.vendorId!)).collect() : await ctx.db.query("contracts").collect();
    return await Promise.all(contracts.map(async (contract) => {
      const vendor = await ctx.db.get(contract.vendorId);
      const fields = contract.extraction ? Object.values(contract.extraction).map((field) => field.confidence) : [];
      return { _id: contract._id, vendorId: contract.vendorId, vendorName: vendor?.name ?? "Unknown vendor", fileName: contract.fileName, status: contract.status, extractionSummary: { acvUsd: contract.extraction?.acvUsd.value ?? null, endDate: contract.extraction?.endDate.value ?? null, autoRenew: contract.extraction?.autoRenew.value ?? null, noticeWindowDays: contract.extraction?.noticeWindowDays.value ?? null, confidenceMin: fields.length ? Math.min(...fields) : 0 }, renewalWindow: contract.renewalWindow ?? false, renewalDeadline: contract.renewalDeadline ?? null };
    }));
  },
});

export const detail = query({
  args: { contractId: v.id("contracts") },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const contract = await ctx.db.get(args.contractId);
    if (!contract) fail("NOT_FOUND", "Contract not found");
    return contract;
  },
});

export const confirmExtraction = mutation({
  args: { contractId: v.id("contracts"), overrides: v.optional(v.any()) },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const contract = await ctx.db.get(args.contractId);
    if (!contract?.extraction) fail("NOT_FOUND", "Parsed contract not found");
    const allowed = new Set(["vendorName", "acvUsd", "startDate", "endDate", "autoRenew", "noticeWindowDays", "seats", "pricePerSeatUsd", "escalatorPct", "paymentTerms", "cancellationClause"]);
    const extraction = structuredClone(contract.extraction);
    for (const [key, value] of Object.entries((args.overrides ?? {}) as Record<string, unknown>)) {
      if (!allowed.has(key)) fail("VALIDATION", `Unsupported extraction field ${key}`);
      const field = extraction[key as keyof typeof extraction];
      if (!field || !("confidence" in field)) fail("VALIDATION", `Unsupported extraction field ${key}`);
      Object.assign(field, { value, confidence: 1, sourceQuote: "Human confirmed" });
    }
    const settings = await ctx.db.query("settings").first();
    if (!settings) fail("NOT_FOUND", "Settings not initialized");
    const deadline = extraction.endDate.value && extraction.noticeWindowDays.value != null ? renewalDeadline(extraction.endDate.value, extraction.noticeWindowDays.value) ?? undefined : undefined;
    await ctx.db.patch(contract._id, { extraction, status: "parsed", humanConfirmedAt: Date.now(), renewalDeadline: deadline, renewalWindow: isRenewalWindow(deadline, settings.renewalRadarDays) });
    await appendEvent(ctx, { type: "contract.parsed", actor: `user:${user._id}`, vendorId: contract.vendorId, payload: { contractId: contract._id, extraction }, summary: `Confirmed extracted terms for ${contract.fileName}.` });
    return { ok: true };
  },
});

export const setCurrent = mutation({
  args: { contractId: v.id("contracts") },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const contract = await ctx.db.get(args.contractId);
    if (!contract) fail("NOT_FOUND", "Contract not found");
    for (const sibling of await ctx.db.query("contracts").withIndex("by_vendor", (q) => q.eq("vendorId", contract.vendorId)).collect()) if (sibling.isCurrent !== (sibling._id === contract._id)) await ctx.db.patch(sibling._id, { isCurrent: sibling._id === contract._id });
    await appendEvent(ctx, { type: "contract.current_changed", actor: `user:${user._id}`, vendorId: contract.vendorId, payload: { contractId: contract._id }, summary: `Set ${contract.fileName} as the current contract.` });
    return { ok: true };
  },
});
