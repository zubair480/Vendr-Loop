import { v } from "convex/values";
import { query } from "./_generated/server";
import { currentUser } from "./lib/authz";

export const records = query({
  args: { status: v.optional(v.union(v.literal("projected"), v.literal("verified"), v.literal("discrepancy"))) },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const rows = args.status ? await ctx.db.query("savingsRecords").withIndex("by_status", (q) => q.eq("status", args.status!)).collect() : await ctx.db.query("savingsRecords").collect();
    return await Promise.all(rows.map(async (row) => ({ ...row, vendorName: (await ctx.db.get(row.vendorId))?.name ?? "Unknown vendor" })));
  },
});
