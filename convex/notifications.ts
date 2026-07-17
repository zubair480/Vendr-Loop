import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { currentUser } from "./lib/authz";

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const user = await currentUser(ctx);
    const rows = await ctx.db.query("notifications").withIndex("by_user_read", (q) => q.eq("userId", user._id)).collect();
    return rows.sort((a, b) => Number(Boolean(a.readAt)) - Number(Boolean(b.readAt)) || b._creationTime - a._creationTime);
  },
});

export const markRead = mutation({
  args: { notificationId: v.optional(v.id("notifications")) },
  handler: async (ctx, args) => {
    const user = await currentUser(ctx);
    const rows = args.notificationId ? [await ctx.db.get(args.notificationId)] : await ctx.db.query("notifications").withIndex("by_user_read", (q) => q.eq("userId", user._id).eq("readAt", undefined)).collect();
    for (const row of rows) if (row?.userId === user._id && !row.readAt) await ctx.db.patch(row._id, { readAt: Date.now() });
    return { ok: true };
  },
});
