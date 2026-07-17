import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

export type AppCtx = QueryCtx | MutationCtx;

export function fail(code: "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "INVALID_STATE" | "VALIDATION" | "PAUSED" | "CONFLICT", message: string): never {
  throw new ConvexError({ code, message });
}

export async function currentUser(ctx: AppCtx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  const email = identity?.email?.trim().toLowerCase();
  if (!email) fail("UNAUTHENTICATED", "Authentication is required");
  const user = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).unique();
  if (!user) fail("UNAUTHENTICATED", "Complete account provisioning before using the application");
  return user;
}

export async function requireRole(ctx: AppCtx, allowed: Array<Doc<"users">["role"]> = ["admin", "approver", "viewer"]) {
  const user = await currentUser(ctx);
  if (!allowed.includes(user.role)) fail("FORBIDDEN", "Your role cannot perform this operation");
  return user;
}

export async function requireApprover(ctx: AppCtx) {
  return await requireRole(ctx, ["admin", "approver"]);
}

export async function requireAdmin(ctx: AppCtx) {
  return await requireRole(ctx, ["admin"]);
}
