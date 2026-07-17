import { v } from "convex/values";
import { query } from "./_generated/server";
import { currentUser } from "./lib/authz";

export const feed = query({
  args: { cursor: v.optional(v.string()), filters: v.optional(v.object({ vendorId: v.optional(v.id("vendors")), typePrefix: v.optional(v.string()), actorKind: v.optional(v.string()) })) },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const cursorAt = args.cursor ? Number(args.cursor) : Number.POSITIVE_INFINITY;
    const source = args.filters?.vendorId
      ? (await ctx.db.query("events").withIndex("by_vendor", (q) => q.eq("vendorId", args.filters!.vendorId)).order("desc").take(250)).filter((event) => event.at < cursorAt)
      : await ctx.db.query("events").withIndex("by_at", (q) => q.lt("at", cursorAt)).order("desc").take(250);
    const filtered = source.filter((event) => (!args.filters?.typePrefix || event.type.startsWith(args.filters.typePrefix)) && (!args.filters?.actorKind || event.actor.startsWith(`${args.filters.actorKind}:`) || event.actor === args.filters.actorKind));
    const page = filtered.slice(0, 50);
    return { page, nextCursor: filtered.length > 50 ? String(page.at(-1)!.at) : null };
  },
});
