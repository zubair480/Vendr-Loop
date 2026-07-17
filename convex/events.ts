import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { appendEvent } from "./lib/eventing";

export const append = internalMutation({
  args: {
    type: v.string(), actor: v.string(), opportunityId: v.optional(v.id("opportunities")), negotiationId: v.optional(v.id("negotiations")),
    vendorId: v.optional(v.id("vendors")), approvalId: v.optional(v.id("approvals")), agentRunId: v.optional(v.id("agentRuns")),
    payload: v.any(), summary: v.string(),
  },
  handler: appendEvent,
});
