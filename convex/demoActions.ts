"use node";

import { v } from "convex/values";
import { api } from "./_generated/api";
import { internalAction } from "./_generated/server";

export const reseed = internalAction({
  args: { ownerEmail: v.string() },
  handler: async (ctx, args) => {
    const secret = process.env.SEED_SECRET;
    if (!secret) throw new Error("SEED_SECRET is required for demo reset");
    return await ctx.runMutation(api.seed.seed, { secret, ownerEmail: args.ownerEmail });
  },
});
