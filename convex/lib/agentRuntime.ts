"use node";

import type { FunctionReference } from "convex/server";
import type { ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";

type RunResult = {
  outputRefs?: string[];
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
};

export class CancelledAgentRun extends Error {}
export class AgentValidationError extends Error {}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function executeAgent(
  ctx: ActionCtx,
  options: {
    agentRunId: string;
    agent: string;
    maxAttempts: number;
    backoffMs: number;
    actionRef: FunctionReference<"action", "internal">;
    actionArgs: Record<string, unknown>;
    run: () => Promise<RunResult>;
  },
) {
  const claimed = await ctx.runMutation(internal.agents.claimRun, { agentRunId: options.agentRunId, agent: options.agent });
  if (!claimed.acquired) return { skipped: true };
  const startedAt = Date.now();
  try {
    const result = await options.run();
    await ctx.runMutation(internal.agents.finishRun, {
      agentRunId: options.agentRunId,
      ...result,
      latencyMs: Date.now() - startedAt,
    });
    return { skipped: false, ...result };
  } catch (error) {
    if (error instanceof CancelledAgentRun) {
      await ctx.runMutation(internal.agents.cancelRun, { agentRunId: options.agentRunId, reason: message(error) });
      return { skipped: false, cancelled: true };
    }
    const validationFailed = error instanceof AgentValidationError;
    const terminal = claimed.run.attempt >= options.maxAttempts;
    const shouldRetry = await ctx.runMutation(internal.agents.recordFailure, {
      agentRunId: options.agentRunId,
      message: message(error).slice(0, 4_000),
      terminal,
      validationFailed,
    });
    if (shouldRetry) {
      await ctx.scheduler.runAfter(options.backoffMs * 2 ** Math.max(0, claimed.run.attempt - 1), options.actionRef, options.actionArgs);
      return { skipped: false, retryScheduled: true };
    }
    throw error;
  }
}
