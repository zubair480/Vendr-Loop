import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, query } from "./_generated/server";
import { currentUser } from "./lib/authz";

export const createRun = internalMutation({
  args: {
    agent: v.string(),
    trigger: v.string(),
    opportunityId: v.optional(v.id("opportunities")),
    negotiationId: v.optional(v.id("negotiations")),
    vendorId: v.optional(v.id("vendors")),
    inputRefs: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => await ctx.db.insert("agentRuns", {
    ...args,
    status: "running",
    attempt: 0,
    error: "__retry__",
  }),
});

export const claimRun = internalMutation({
  args: { agentRunId: v.id("agentRuns"), agent: v.string() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.agentRunId);
    if (!run || run.agent !== args.agent || run.status === "succeeded" || run.status === "cancelled" || run.status === "failed") {
      return { acquired: false, run };
    }
    if (!run.error?.startsWith("__retry__")) return { acquired: false, run };
    await ctx.db.patch(run._id, { attempt: run.attempt + 1, error: `__claimed__:${run.attempt + 1}` });
    return { acquired: true, run: { ...run, attempt: run.attempt + 1 } };
  },
});

export const finishRun = internalMutation({
  args: {
    agentRunId: v.id("agentRuns"),
    outputRefs: v.optional(v.array(v.string())),
    model: v.optional(v.string()),
    promptTokens: v.optional(v.number()),
    completionTokens: v.optional(v.number()),
    latencyMs: v.number(),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.agentRunId);
    if (!run || run.status === "succeeded") return false;
    await ctx.db.patch(run._id, {
      outputRefs: args.outputRefs,
      model: args.model,
      promptTokens: args.promptTokens,
      completionTokens: args.completionTokens,
      latencyMs: args.latencyMs,
      status: "succeeded",
      error: undefined,
    });
    return true;
  },
});

export const recordFailure = internalMutation({
  args: {
    agentRunId: v.id("agentRuns"),
    message: v.string(),
    terminal: v.boolean(),
    validationFailed: v.boolean(),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.agentRunId);
    if (!run || run.status === "succeeded" || run.status === "cancelled") return false;
    if (!args.terminal) {
      await ctx.db.patch(run._id, { status: args.validationFailed ? "validation_failed" : "running", error: `__retry__:${args.message}` });
      return true;
    }
    await ctx.db.patch(run._id, { status: args.validationFailed ? "validation_failed" : "failed", error: args.message });
    if (run.opportunityId) {
      const opportunity = await ctx.db.get(run.opportunityId);
      if (opportunity && ["planning", "error"].includes(opportunity.status)) {
        await ctx.scheduler.runAfter(0, internal.loop.transitionOpportunity, {
          opportunityId: opportunity._id,
          to: "error",
          actor: `agent:${run.agent}`,
          agentRunId: run._id,
          type: "agent.failed",
          payload: { agent: run.agent, error: args.message, retriable: true, attempt: run.attempt },
          summary: `${run.agent.replaceAll("_", " ")} failed after ${run.attempt} attempt${run.attempt === 1 ? "" : "s"}.`,
        });
      }
    } else {
      await ctx.db.insert("events", { type: "agent.failed", at: Date.now(), actor: `agent:${run.agent}`, negotiationId: run.negotiationId, vendorId: run.vendorId, agentRunId: run._id, payload: { agent: run.agent, error: args.message, retriable: false, attempt: run.attempt }, summary: `${run.agent.replaceAll("_", " ")} failed after ${run.attempt} attempt${run.attempt === 1 ? "" : "s"}.` });
    }
    return false;
  },
});

export const cancelRun = internalMutation({
  args: { agentRunId: v.id("agentRuns"), reason: v.string() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.agentRunId);
    if (!run || run.status === "succeeded") return false;
    await ctx.db.patch(run._id, { status: "cancelled", error: args.reason });
    return true;
  },
});

export const runs = query({
  args: { agent: v.optional(v.string()), status: v.optional(v.string()), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const cursorAt = args.cursor ? Number(args.cursor) : Number.POSITIVE_INFINITY;
    const source = args.agent
      ? await ctx.db.query("agentRuns").withIndex("by_agent", (q) => q.eq("agent", args.agent!).lt("_creationTime", cursorAt)).order("desc").take(101)
      : await ctx.db.query("agentRuns").withIndex("by_creation_time", (q) => q.lt("_creationTime", cursorAt)).order("desc").take(101);
    const filtered = source.filter((run) => !args.status || run.status === args.status);
    const page = filtered.slice(0, 50);
    return { page, nextCursor: filtered.length > 50 ? String(page.at(-1)!._creationTime) : null };
  },
});
