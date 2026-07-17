import { mutation } from "./_generated/server";
import { fail } from "./lib/authz";

export const heartbeat = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity?.email) fail("UNAUTHENTICATED", "Pomerium identity is required");
    const email = identity.email.trim().toLowerCase();
    const existing = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).unique();
    if (existing) {
      await ctx.db.patch(existing._id, { lastSeenAt: Date.now(), name: identity.name?.trim() || existing.name });
      return await ctx.db.get(existing._id);
    }
    const userId = await ctx.db.insert("users", { email, name: identity.name?.trim() || email.split("@")[0]!, role: "viewer", lastSeenAt: Date.now() });
    return await ctx.db.get(userId);
  },
});
