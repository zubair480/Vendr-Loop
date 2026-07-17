import type { FunctionReference } from "convex/server";
import type { GenericId } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";

type EventInput = {
  type: string;
  actor: string;
  opportunityId?: GenericId<"opportunities">;
  negotiationId?: GenericId<"negotiations">;
  vendorId?: GenericId<"vendors">;
  approvalId?: GenericId<"approvals">;
  agentRunId?: GenericId<"agentRuns">;
  payload: Record<string, unknown>;
  summary: string;
};

export async function scheduleAgent(
  ctx: MutationCtx,
  input: {
    agent: string;
    trigger: string;
    action: FunctionReference<"action", "internal">;
    args: Record<string, unknown>;
    opportunityId?: GenericId<"opportunities">;
    negotiationId?: GenericId<"negotiations">;
    vendorId?: GenericId<"vendors">;
    inputRefs: string[];
    delayMs?: number;
  },
) {
  const agentRunId = await ctx.db.insert("agentRuns", {
    agent: input.agent,
    trigger: input.trigger,
    status: "running",
    opportunityId: input.opportunityId,
    negotiationId: input.negotiationId,
    vendorId: input.vendorId,
    attempt: 0,
    inputRefs: input.inputRefs,
    error: "__retry__",
  });
  await ctx.scheduler.runAfter(input.delayMs ?? 0, input.action, { agentRunId, ...input.args });
  return agentRunId;
}

export async function appendEvent(ctx: MutationCtx, input: EventInput) {
  const eventId = await ctx.db.insert("events", { ...input, at: Date.now() });
  const refs = [eventId, input.opportunityId, input.negotiationId, input.vendorId, input.approvalId].filter(Boolean).map(String);
  const actions = internal as unknown as Record<string, {
    run: FunctionReference<"action", "internal">;
    runPlan: FunctionReference<"action", "internal">;
    runEvaluate: FunctionReference<"action", "internal">;
  }>;

  if (input.type === "import.received") {
    await scheduleAgent(ctx, { agent: "spend_discovery", trigger: input.type, action: actions["agents/spendDiscovery"]!.run, args: { importId: input.payload.importId }, inputRefs: refs });
  } else if (input.type === "contract.uploaded") {
    await scheduleAgent(ctx, { agent: "contract_intelligence", trigger: input.type, action: actions["agents/contractIntelligence"]!.run, args: { contractId: input.payload.contractId }, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "renewal.window_entered") {
    await scheduleAgent(ctx, { agent: "usage_analysis", trigger: input.type, action: actions["agents/usageAnalysis"]!.run, args: { vendorId: input.vendorId }, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "opportunity.detected") {
    await scheduleAgent(ctx, { agent: "market_research", trigger: input.type, action: actions["agents/marketResearch"]!.run, args: { opportunityId: input.opportunityId }, opportunityId: input.opportunityId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "opportunity.retry" && input.opportunityId) {
    const agent = String(input.payload.agent ?? "market_research");
    if (agent === "market_research") await scheduleAgent(ctx, { agent, trigger: input.type, action: actions["agents/marketResearch"]!.run, args: { opportunityId: input.opportunityId }, opportunityId: input.opportunityId, vendorId: input.vendorId, inputRefs: refs });
    else await scheduleAgent(ctx, { agent: "negotiation", trigger: input.type, action: actions["agents/negotiation"]!.runPlan, args: { opportunityId: input.opportunityId }, opportunityId: input.opportunityId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "research.completed") {
    await scheduleAgent(ctx, { agent: "negotiation", trigger: input.type, action: actions["agents/negotiation"]!.runPlan, args: { opportunityId: input.opportunityId }, opportunityId: input.opportunityId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "plan.created" || input.type === "plan.revised") {
    await scheduleAgent(ctx, { agent: "approval", trigger: input.type, action: actions["agents/approval"]!.run, args: { opportunityId: input.opportunityId }, opportunityId: input.opportunityId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "approval.granted") {
    await scheduleAgent(ctx, { agent: "execution", trigger: input.type, action: actions["agents/execution"]!.run, args: { approvalId: input.approvalId }, opportunityId: input.opportunityId, negotiationId: input.negotiationId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "email.received") {
    await scheduleAgent(ctx, { agent: "negotiation", trigger: input.type, action: actions["agents/negotiation"]!.runEvaluate, args: { negotiationId: input.negotiationId, messageId: input.payload.messageId }, opportunityId: input.opportunityId, negotiationId: input.negotiationId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "evaluation.completed") {
    await scheduleAgent(ctx, { agent: "approval", trigger: input.type, action: actions["agents/approval"]!.run, args: { opportunityId: input.opportunityId, negotiationId: input.negotiationId, messageId: input.payload.messageId }, opportunityId: input.opportunityId, negotiationId: input.negotiationId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "negotiation.closed") {
    if (input.payload.outcome === "accepted") {
      await scheduleAgent(ctx, { agent: "savings_verification", trigger: input.type, action: actions["agents/savingsVerification"]!.run, args: { negotiationId: input.negotiationId }, opportunityId: input.opportunityId, negotiationId: input.negotiationId, vendorId: input.vendorId, inputRefs: refs });
    }
    await scheduleAgent(ctx, { agent: "learning", trigger: input.type, action: actions["agents/learning"]!.run, args: { negotiationId: input.negotiationId, trigger: "deal_closed" }, opportunityId: input.opportunityId, negotiationId: input.negotiationId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "approval.rejected") {
    await scheduleAgent(ctx, { agent: "learning", trigger: input.type, action: actions["agents/learning"]!.run, args: { negotiationId: input.negotiationId, approvalId: input.approvalId, trigger: "rejection" }, opportunityId: input.opportunityId, negotiationId: input.negotiationId, vendorId: input.vendorId, inputRefs: refs });
  } else if (input.type === "savings.verified" && Number(input.payload.variance ?? 0) !== 0) {
    await scheduleAgent(ctx, { agent: "learning", trigger: input.type, action: actions["agents/learning"]!.run, args: { negotiationId: input.negotiationId, trigger: "variance" }, opportunityId: input.opportunityId, negotiationId: input.negotiationId, vendorId: input.vendorId, inputRefs: refs });
  }
  return eventId;
}
