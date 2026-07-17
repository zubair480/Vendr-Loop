import { ConvexError, v } from "convex/values";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { appendEvent } from "./lib/eventing";

async function uploader(ctx: MutationCtx, email: string) {
  const user = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase())).unique();
  if (!user || !["admin", "approver"].includes(user.role)) throw new ConvexError({ code: "FORBIDDEN", message: "Approver role is required" });
  return user;
}

export const generateUploadUrl = internalMutation({ args: {}, handler: async (ctx) => await ctx.storage.generateUploadUrl() });

export const createContract = internalMutation({
  args: { email: v.string(), storageId: v.id("_storage"), fileName: v.string(), rawText: v.string(), vendorId: v.optional(v.id("vendors")), vendorNameHint: v.optional(v.string()), parseFailed: v.boolean() },
  handler: async (ctx, args) => {
    const user = await uploader(ctx, args.email);
    let vendor = args.vendorId ? await ctx.db.get(args.vendorId) : null;
    if (!vendor) {
      const name = args.vendorNameHint?.trim() || args.fileName.replace(/\.(pdf|txt)$/i, "");
      const normalizedName = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      vendor = await ctx.db.query("vendors").withIndex("by_normalizedName", (q) => q.eq("normalizedName", normalizedName)).unique();
      if (!vendor) vendor = await ctx.db.get(await ctx.db.insert("vendors", { name, normalizedName, category: "other", annualizedSpend: 0, needsReview: true, status: "active" }));
    }
    if (!vendor) throw new ConvexError({ code: "VALIDATION", message: "Vendor could not be resolved" });
    const contractId = await ctx.db.insert("contracts", { vendorId: vendor._id, fileName: args.fileName, storageId: args.storageId, rawText: args.rawText, status: args.parseFailed ? "parse_failed" : "parsing", isCurrent: true });
    await appendEvent(ctx, { type: "contract.uploaded", actor: `user:${user._id}`, vendorId: vendor._id, payload: { contractId }, summary: `Uploaded contract ${args.fileName}.` });
    return contractId;
  },
});

export const createImport = internalMutation({
  args: { email: v.string(), kind: v.union(v.literal("invoices"), v.literal("usage")), fileName: v.string(), rows: v.array(v.object({ rowNumber: v.number(), data: v.any(), status: v.union(v.literal("pending"), v.literal("rejected")), rejectReason: v.optional(v.string()) })) },
  handler: async (ctx, args) => {
    const user = await uploader(ctx, args.email);
    const rejectedCount = args.rows.filter((row) => row.status === "rejected").length;
    const importId = await ctx.db.insert("rawImports", { kind: args.kind, fileName: args.fileName, uploadedBy: user._id, rows: args.rows, rowCount: args.rows.length, rejectedCount });
    await appendEvent(ctx, { type: "import.received", actor: `user:${user._id}`, payload: { importId, kind: args.kind }, summary: `Uploaded ${args.fileName}: ${args.rows.length - rejectedCount} accepted, ${rejectedCount} rejected.` });
    return importId;
  },
});
