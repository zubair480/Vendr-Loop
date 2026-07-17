import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { applyOpportunityPolicy, clampCalibration, normalizeVendorName, renewalDeadline, tokenOverlap } from "./lib/businessLogic";
import { appendEvent } from "./lib/eventing";
import { contractExtraction, messageEvaluation, opportunityType, researchAlternative, researchBenchmarkRange } from "./lib/validators";

async function settings(ctx: QueryCtx | MutationCtx) {
  const row = await ctx.db.query("settings").first();
  if (!row) throw new Error("Settings have not been initialized");
  return row;
}

async function requireRun(ctx: QueryCtx | MutationCtx, runId: Id<"agentRuns">, agent: string) {
  const run = await ctx.db.get(runId);
  if (!run || run.agent !== agent) throw new Error(`Agent run is not valid for ${agent}`);
  return run;
}

async function currentPlaybook(ctx: QueryCtx | MutationCtx, vendor: Doc<"vendors">) {
  const vendorPlaybook = await ctx.db.query("playbooks").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).unique();
  const playbook = vendorPlaybook ?? await ctx.db.query("playbooks").withIndex("by_category", (q) => q.eq("category", vendor.category)).first();
  if (!playbook?.currentVersionId) return { playbook, version: null };
  return { playbook, version: await ctx.db.get(playbook.currentVersionId) };
}

async function ensurePlaybook(ctx: MutationCtx, vendor: Doc<"vendors">) {
  const existing = await currentPlaybook(ctx, vendor);
  if (existing.playbook && existing.version) return { playbook: existing.playbook, version: existing.version };
  const playbookId = existing.playbook?._id ?? await ctx.db.insert("playbooks", {
    scope: "category",
    category: vendor.category,
    estimateCalibration: 1,
  });
  const versionId = await ctx.db.insert("playbookVersions", {
    playbookId,
    version: 1,
    rules: [],
    changeSummary: `Initial ${vendor.category} playbook`,
    authoredBy: "agent:learning",
  });
  await ctx.db.patch(playbookId, { currentVersionId: versionId });
  return { playbook: await ctx.db.get(playbookId), version: await ctx.db.get(versionId) };
}

export const spendDiscoveryInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), importId: v.optional(v.id("rawImports")) },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "spend_discovery");
    const imports = args.importId
      ? [await ctx.db.get(args.importId)].filter((row): row is Doc<"rawImports"> => Boolean(row))
      : (await ctx.db.query("rawImports").collect()).filter((row) => row.rows.some((item) => item.status === "pending"));
    const vendors = (await ctx.db.query("vendors").withIndex("by_status", (q) => q.eq("status", "active")).collect()).filter((vendor) => !vendor.mergedIntoId);
    return { imports, vendors };
  },
});

const vendorMatch = v.object({
  raw: v.string(),
  vendorId: v.union(v.string(), v.null()),
  canonicalName: v.string(),
  category: v.string(),
  confidence: v.number(),
});

export const processImport = internalMutation({
  args: { agentRunId: v.id("agentRuns"), importId: v.id("rawImports"), matches: v.array(vendorMatch) },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "spend_discovery");
    const rawImport = await ctx.db.get(args.importId);
    if (!rawImport) throw new Error("Import was deleted");
    const known = (await ctx.db.query("vendors").withIndex("by_status", (q) => q.eq("status", "active")).collect()).filter((vendor) => !vendor.mergedIntoId);
    const matchByRaw = new Map(args.matches.map((match) => [match.raw, match]));
    const rows = [...rawImport.rows];
    const outputRefs: string[] = [];
    let rejectedCount = rows.filter((row) => row.status === "rejected").length;

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      if (row.status !== "pending") continue;
      const data = row.data as Record<string, unknown>;
      const rawName = String(data.vendor ?? "").trim();
      try {
        if (!rawName) throw new Error("vendor is required");
        const normalized = normalizeVendorName(rawName);
        let vendor = known.find((candidate) => candidate.normalizedName === normalized || (candidate.domain && candidate.domain === String(data.domain ?? "")));
        if (!vendor) {
          const match = matchByRaw.get(rawName);
          if (match?.vendorId) vendor = known.find((candidate) => candidate._id === match.vendorId);
          if (!vendor) {
            const category = match?.category ?? "other";
            const vendorId = await ctx.db.insert("vendors", {
              name: match?.canonicalName || rawName,
              normalizedName: normalizeVendorName(match?.canonicalName || rawName),
              category: category as Doc<"vendors">["category"],
              emailStatus: "ok",
              annualizedSpend: 0,
              needsReview: !match || match.confidence < 0.7,
              status: "active",
            });
            vendor = (await ctx.db.get(vendorId))!;
            known.push(vendor);
            await appendEvent(ctx, {
              type: "vendor.created",
              actor: "agent:spend_discovery",
              vendorId,
              agentRunId: run._id,
              payload: {},
              summary: `Created canonical vendor ${vendor.name}.`,
            });
          }
        }
        if (rawImport.kind === "invoices") {
          const amountUsd = Number(data.amount_usd);
          const periodStart = String(data.period_start ?? "");
          const periodEnd = String(data.period_end ?? "");
          if (!(amountUsd > 0) || !Number.isFinite(Date.parse(periodStart)) || !Number.isFinite(Date.parse(periodEnd))) throw new Error("amount and period dates must be valid");
          const invoiceId = await ctx.db.insert("invoices", {
            vendorId: vendor._id,
            amountUsd,
            periodStart,
            periodEnd,
            source: "import",
            importId: rawImport._id,
            externalRef: data.external_ref ? String(data.external_ref) : undefined,
          });
          outputRefs.push(invoiceId);
        } else {
          const totalSeats = Number(data.total_seats);
          const activeSeats30d = Number(data.active_seats_30d);
          const snapshotDate = String(data.snapshot_date ?? "");
          if (!Number.isInteger(totalSeats) || !Number.isInteger(activeSeats30d) || totalSeats < 0 || activeSeats30d < 0 || activeSeats30d > totalSeats || !Number.isFinite(Date.parse(snapshotDate))) {
            throw new Error("seat counts and snapshot date must be valid");
          }
          const existing = await ctx.db.query("usageSnapshots").withIndex("by_vendor_date", (q) => q.eq("vendorId", vendor!._id).eq("snapshotDate", snapshotDate)).unique();
          if (existing) await ctx.db.patch(existing._id, { totalSeats, activeSeats30d, importId: rawImport._id });
          else outputRefs.push(await ctx.db.insert("usageSnapshots", { vendorId: vendor._id, snapshotDate, totalSeats, activeSeats30d, importId: rawImport._id }));
        }
        rows[index] = { ...row, status: "processed", rejectReason: undefined };
      } catch (error) {
        rejectedCount += 1;
        rows[index] = { ...row, status: "rejected", rejectReason: error instanceof Error ? error.message : String(error) };
      }
    }

    await ctx.db.patch(rawImport._id, { rows, rejectedCount });
    for (const vendor of known) {
      const invoices = await ctx.db.query("invoices").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect();
      if (invoices.length === 0) continue;
      const latest = [...invoices].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0]!;
      const monthly = invoices.slice(-12).reduce((sum, invoice) => sum + invoice.amountUsd, 0) / Math.min(invoices.length, 12);
      await ctx.db.patch(vendor._id, { annualizedSpend: Math.round(monthly * 12 * 100) / 100, lastInvoiceAt: Date.parse(latest.periodEnd) });
    }
    await appendEvent(ctx, {
      type: "import.processed",
      actor: "agent:spend_discovery",
      agentRunId: run._id,
      payload: { importId: rawImport._id, rowCount: rawImport.rowCount, rejectedCount },
      summary: `Processed ${rawImport.fileName}: ${rawImport.rowCount - rejectedCount} accepted, ${rejectedCount} rejected.`,
    });
    return outputRefs;
  },
});

export const contractInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), contractId: v.id("contracts") },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "contract_intelligence");
    const contract = await ctx.db.get(args.contractId);
    if (!contract) throw new Error("Contract was deleted");
    const vendor = await ctx.db.get(contract.vendorId);
    return { contract, vendor, settings: await settings(ctx) };
  },
});

export const markContractParseFailed = internalMutation({
  args: { agentRunId: v.id("agentRuns"), contractId: v.id("contracts"), reason: v.string() },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "contract_intelligence");
    const contract = await ctx.db.get(args.contractId);
    if (!contract) return;
    await ctx.db.patch(contract._id, { status: "parse_failed" });
    await appendEvent(ctx, { type: "contract.parse_failed", actor: "agent:contract_intelligence", vendorId: contract.vendorId, agentRunId: run._id, payload: { contractId: contract._id, reason: args.reason }, summary: `Could not parse ${contract.fileName}: ${args.reason}.` });
  },
});

export const saveContractExtraction = internalMutation({
  args: { agentRunId: v.id("agentRuns"), contractId: v.id("contracts"), extraction: contractExtraction },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "contract_intelligence");
    const contract = await ctx.db.get(args.contractId);
    if (!contract) throw new Error("Contract was deleted");
    const appSettings = await settings(ctx);
    const endDate = args.extraction.endDate.value;
    const noticeDays = args.extraction.noticeWindowDays.value;
    const deadline = endDate && noticeDays != null ? renewalDeadline(endDate, noticeDays) ?? undefined : undefined;
    const needsReview = args.extraction.endDate.confidence < 0.6 || args.extraction.acvUsd.confidence < 0.6;
    const inWindow = deadline ? Date.parse(deadline) <= Date.now() + appSettings.renewalRadarDays * 86_400_000 && Date.parse(deadline) >= Date.now() : false;
    await ctx.db.patch(contract._id, { extraction: args.extraction, status: needsReview ? "parsed_needs_review" : "parsed", renewalDeadline: deadline, renewalWindow: inWindow });
    await appendEvent(ctx, { type: "contract.parsed", actor: "agent:contract_intelligence", vendorId: contract.vendorId, agentRunId: run._id, payload: { contractId: contract._id, extraction: args.extraction }, summary: `Parsed contract terms for ${contract.fileName}.` });
    return contract._id;
  },
});

export const usageAnalysisInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), vendorId: v.id("vendors") },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "usage_analysis");
    const vendor = await ctx.db.get(args.vendorId);
    if (!vendor || vendor.status !== "active") throw new Error("Vendor is unavailable");
    const invoices = await ctx.db.query("invoices").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).order("desc").take(6);
    const usage = await ctx.db.query("usageSnapshots").withIndex("by_vendor_date", (q) => q.eq("vendorId", vendor._id)).order("desc").take(3);
    const contracts = await ctx.db.query("contracts").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect();
    const contract = contracts.find((item) => item.isCurrent) ?? null;
    const peers = (await ctx.db.query("vendors").withIndex("by_category", (q) => q.eq("category", vendor.category)).collect()).filter((item) => item._id !== vendor._id && item.status === "active" && !item.mergedIntoId);
    const opportunities = await ctx.db.query("opportunities").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect();
    const playbook = await currentPlaybook(ctx, vendor);
    return { vendor, invoices, usage, contract, peers, opportunities, playbook, settings: await settings(ctx) };
  },
});

const analyzedOpportunity = v.object({
  type: opportunityType,
  estimatedAnnualSavingsUsd: v.number(),
  confidence: v.number(),
  evidence: v.array(v.string()),
  rationale: v.string(),
  relatedVendorId: v.optional(v.id("vendors")),
});

export const saveOpportunities = internalMutation({
  args: { agentRunId: v.id("agentRuns"), vendorId: v.id("vendors"), opportunities: v.array(analyzedOpportunity) },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "usage_analysis");
    const vendor = await ctx.db.get(args.vendorId);
    if (!vendor) throw new Error("Vendor was deleted");
    const appSettings = await settings(ctx);
    const playbook = await currentPlaybook(ctx, vendor);
    const calibration = playbook.playbook?.estimateCalibration ?? 1;
    const outputRefs: string[] = [];
    for (const candidate of args.opportunities) {
      const prior = await ctx.db.query("opportunities").withIndex("by_vendor_type_status", (q) => q.eq("vendorId", vendor._id).eq("type", candidate.type).eq("status", "detected")).first();
      const suppressed = (await ctx.db.query("opportunities").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect()).some((item) => item.type === candidate.type && (item.suppressedUntil ?? 0) > Date.now());
      if (prior || suppressed) continue;
      const policy = applyOpportunityPolicy(candidate.estimatedAnnualSavingsUsd, calibration, appSettings.minOpportunityValue);
      const opportunityId = await ctx.db.insert("opportunities", { ...candidate, vendorId: vendor._id, ...policy });
      outputRefs.push(opportunityId);
      if (policy.status === "detected") {
        await appendEvent(ctx, { type: "opportunity.detected", actor: "agent:usage_analysis", opportunityId, vendorId: vendor._id, agentRunId: run._id, payload: { type: candidate.type, estimatedAnnualSavings: policy.estimatedAnnualSavingsUsd, confidence: candidate.confidence }, summary: `Detected ${candidate.type.replaceAll("_", " ")} opportunity for ${vendor.name}: $${policy.estimatedAnnualSavingsUsd.toLocaleString("en-US")}/yr.` });
      } else {
        await appendEvent(ctx, { type: "opportunity.dismissed", actor: "agent:usage_analysis", opportunityId, vendorId: vendor._id, agentRunId: run._id, payload: { reason: "low_value" }, summary: `Dismissed low-value opportunity for ${vendor.name}.` });
      }
    }
    return outputRefs;
  },
});

export const marketResearchInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), opportunityId: v.id("opportunities") },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "market_research");
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) throw new Error("Opportunity was deleted");
    const vendor = await ctx.db.get(opportunity.vendorId);
    if (!vendor) throw new Error("Vendor was deleted");
    const contracts = await ctx.db.query("contracts").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect();
    return { opportunity, vendor, contract: contracts.find((item) => item.isCurrent) ?? null, playbook: await currentPlaybook(ctx, vendor), settings: await settings(ctx) };
  },
});

export const saveResearchBrief = internalMutation({
  args: {
    agentRunId: v.id("agentRuns"), opportunityId: v.id("opportunities"),
    alternatives: v.array(researchAlternative), benchmarkRange: researchBenchmarkRange,
    leveragePoints: v.array(v.string()), risks: v.array(v.string()), sourcesNote: v.string(),
  },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "market_research");
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) throw new Error("Opportunity was deleted");
    const vendor = await ctx.db.get(opportunity.vendorId);
    if (!vendor) throw new Error("Vendor was deleted");
    const existing = await ctx.db.query("researchBriefs").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).unique();
    const values = { alternatives: args.alternatives, benchmarkRange: args.benchmarkRange, leveragePoints: args.leveragePoints, risks: args.risks, sourcesNote: args.sourcesNote, agentRunId: run._id };
    const researchBriefId = existing ? (await ctx.db.patch(existing._id, values), existing._id) : await ctx.db.insert("researchBriefs", { opportunityId: opportunity._id, ...values });
    await ensurePlaybook(ctx, vendor);
    await appendEvent(ctx, { type: "research.completed", actor: "agent:market_research", opportunityId: opportunity._id, vendorId: vendor._id, agentRunId: run._id, payload: { researchBriefId }, summary: `Completed market research for ${vendor.name}.` });
    return researchBriefId;
  },
});

export const planInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), opportunityId: v.id("opportunities") },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "negotiation");
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) throw new Error("Opportunity was deleted");
    const vendor = await ctx.db.get(opportunity.vendorId);
    if (!vendor) throw new Error("Vendor was deleted");
    const research = await ctx.db.query("researchBriefs").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).unique();
    const contracts = await ctx.db.query("contracts").withIndex("by_vendor", (q) => q.eq("vendorId", vendor._id)).collect();
    return { opportunity, vendor, research, contract: contracts.find((item) => item.isCurrent) ?? null, playbook: await currentPlaybook(ctx, vendor), settings: await settings(ctx) };
  },
});

export const savePlan = internalMutation({
  args: { agentRunId: v.id("agentRuns"), opportunityId: v.id("opportunities"), plan: v.any() },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "negotiation");
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) throw new Error("Opportunity was deleted");
    const vendor = await ctx.db.get(opportunity.vendorId);
    if (!vendor) throw new Error("Vendor was deleted");
    const playbook = await ensurePlaybook(ctx, vendor);
    const previous = await ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).order("desc").first();
    const planId = await ctx.db.insert("negotiationPlans", {
      opportunityId: opportunity._id,
      revision: (previous?.revision ?? 0) + 1,
      ...args.plan,
      playbookVersionId: playbook.version!._id,
      agentRunId: run._id,
    });
    return { planId, revision: (previous?.revision ?? 0) + 1 };
  },
});

export const evaluationInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.id("negotiations"), messageId: v.id("negotiationMessages") },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "negotiation");
    const negotiation = await ctx.db.get(args.negotiationId);
    const inbound = await ctx.db.get(args.messageId);
    if (!negotiation || !inbound || inbound.negotiationId !== negotiation._id) throw new Error("Negotiation message is unavailable");
    const plan = await ctx.db.get(negotiation.planId);
    const vendor = await ctx.db.get(negotiation.vendorId);
    const thread = await ctx.db.query("negotiationMessages").withIndex("by_negotiation", (q) => q.eq("negotiationId", negotiation._id)).order("asc").collect();
    return { negotiation, inbound, plan, vendor, thread, playbook: vendor ? await currentPlaybook(ctx, vendor) : null };
  },
});

export const saveEvaluation = internalMutation({
  args: { agentRunId: v.id("agentRuns"), messageId: v.id("negotiationMessages"), evaluation: messageEvaluation, oooReturnDate: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "negotiation");
    const message = await ctx.db.get(args.messageId);
    if (!message) throw new Error("Message was deleted");
    const negotiation = await ctx.db.get(message.negotiationId);
    if (!negotiation) throw new Error("Negotiation was deleted");
    const opportunity = await ctx.db.get(negotiation.opportunityId);
    await ctx.db.patch(message._id, { evaluation: args.evaluation, needsHumanTriage: args.evaluation.classification === "unrelated" });
    await appendEvent(ctx, { type: "evaluation.completed", actor: "agent:negotiation", opportunityId: opportunity?._id, negotiationId: negotiation._id, vendorId: negotiation.vendorId, agentRunId: run._id, payload: { messageId: message._id, classification: args.evaluation.classification, extractedOffer: args.evaluation.extractedOffer, recommendation: args.evaluation.recommendation, oooReturnDate: args.oooReturnDate }, summary: `Evaluated ${message.fromEmail}'s reply: ${args.evaluation.classification.replaceAll("_", " ")}.` });
    return message._id;
  },
});

export const approvalInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), opportunityId: v.id("opportunities"), negotiationId: v.optional(v.id("negotiations")), messageId: v.optional(v.id("negotiationMessages")) },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "approval");
    const opportunity = await ctx.db.get(args.opportunityId);
    if (!opportunity) throw new Error("Opportunity was deleted");
    const vendor = await ctx.db.get(opportunity.vendorId);
    const plans = await ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).collect();
    const plan = [...plans].sort((a, b) => b.revision - a.revision)[0] ?? null;
    const negotiation = args.negotiationId ? await ctx.db.get(args.negotiationId) : null;
    const message = args.messageId ? await ctx.db.get(args.messageId) : null;
    return { opportunity, vendor, plan, negotiation, message, settings: await settings(ctx) };
  },
});

export const createApproval = internalMutation({
  args: { agentRunId: v.id("agentRuns"), opportunityId: v.id("opportunities"), negotiationId: v.optional(v.id("negotiations")), action: v.string(), route: v.string(), draft: v.any(), economics: v.any() },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "approval");
    const appSettings = await settings(ctx);
    const approvalId = await ctx.db.insert("approvals", {
      opportunityId: args.opportunityId,
      negotiationId: args.negotiationId,
      action: args.action as Doc<"approvals">["action"],
      route: args.route as Doc<"approvals">["route"],
      status: args.route === "auto" ? "approved" : "pending",
      draft: args.draft,
      finalDraft: args.route === "auto" ? args.draft : undefined,
      economics: args.economics,
      decidedBy: args.route === "auto" ? "auto" : undefined,
      decidedAt: args.route === "auto" ? Date.now() : undefined,
      expiresAt: appSettings.demoMode ? undefined : Date.now() + appSettings.approvalExpiryDays * 86_400_000,
    });
    const opportunity = await ctx.db.get(args.opportunityId);
    const vendor = opportunity ? await ctx.db.get(opportunity.vendorId) : null;
    await appendEvent(ctx, { type: "approval.requested", actor: "agent:approval", opportunityId: args.opportunityId, negotiationId: args.negotiationId, vendorId: vendor?._id, approvalId, agentRunId: run._id, payload: { approvalId, route: args.route, action: args.action }, summary: `${args.route === "auto" ? "Auto-approved" : "Requested approval for"} ${args.action.replaceAll("_", " ")} for ${vendor?.name ?? "vendor"}.` });
    return approvalId;
  },
});

export const executionInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), approvalId: v.id("approvals") },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "execution");
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) throw new Error("Approval was deleted");
    const opportunity = await ctx.db.get(approval.opportunityId);
    const vendor = opportunity ? await ctx.db.get(opportunity.vendorId) : null;
    const negotiation = approval.negotiationId ? await ctx.db.get(approval.negotiationId) : null;
    const plans = opportunity ? await ctx.db.query("negotiationPlans").withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id)).collect() : [];
    const plan = [...plans].sort((a, b) => b.revision - a.revision)[0] ?? null;
    return { approval, opportunity, vendor, negotiation, plan, settings: await settings(ctx) };
  },
});

export const savingsInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.id("negotiations") },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "savings_verification");
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) throw new Error("Negotiation was deleted");
    const opportunity = await ctx.db.get(negotiation.opportunityId);
    const vendor = await ctx.db.get(negotiation.vendorId);
    const messages = await ctx.db.query("negotiationMessages").withIndex("by_negotiation", (q) => q.eq("negotiationId", negotiation._id)).collect();
    const invoices = await ctx.db.query("invoices").withIndex("by_vendor", (q) => q.eq("vendorId", negotiation.vendorId)).collect();
    const existing = await ctx.db.query("savingsRecords").withIndex("by_vendor", (q) => q.eq("vendorId", negotiation.vendorId)).first();
    return { negotiation, opportunity, vendor, messages, invoices, existing };
  },
});

export const saveSavingsRecord = internalMutation({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.id("negotiations"), record: v.any() },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "savings_verification");
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) throw new Error("Negotiation was deleted");
    const existing = await ctx.db.query("savingsRecords").withIndex("by_vendor", (q) => q.eq("vendorId", negotiation.vendorId)).first();
    const savingsRecordId = existing ? (await ctx.db.patch(existing._id, args.record), existing._id) : await ctx.db.insert("savingsRecords", { negotiationId: negotiation._id, vendorId: negotiation.vendorId, ...args.record });
    const opportunity = await ctx.db.get(negotiation.opportunityId);
    const eventType = args.record.status === "verified" ? "savings.verified" : args.record.status === "discrepancy" ? "savings.discrepancy" : "savings.projected";
    await appendEvent(ctx, { type: eventType, actor: "agent:savings_verification", opportunityId: opportunity?._id, negotiationId: negotiation._id, vendorId: negotiation.vendorId, agentRunId: run._id, payload: { savingsRecordId, projectedAnnual: args.record.projectedAnnualSavingsUsd, verifiedAnnual: args.record.verifiedAnnualSavingsUsd, variance: args.record.variancePct, expected: args.record.expectedPerInvoiceUsd, actual: args.record.actualPerInvoiceUsd }, summary: `${eventType === "savings.projected" ? "Projected" : eventType === "savings.verified" ? "Verified" : "Flagged a discrepancy in"} savings for ${String(negotiation.vendorId)}.` });
    return savingsRecordId;
  },
});

export const learningInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.optional(v.id("negotiations")), approvalId: v.optional(v.id("approvals")), trigger: v.string() },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "learning");
    const negotiation = args.negotiationId ? await ctx.db.get(args.negotiationId) : null;
    const opportunity = negotiation ? await ctx.db.get(negotiation.opportunityId) : null;
    const vendor = negotiation ? await ctx.db.get(negotiation.vendorId) : opportunity ? await ctx.db.get(opportunity.vendorId) : null;
    const approval = args.approvalId ? await ctx.db.get(args.approvalId) : null;
    const thread = negotiation ? await ctx.db.query("negotiationMessages").withIndex("by_negotiation", (q) => q.eq("negotiationId", negotiation._id)).collect() : [];
    const savings = negotiation ? await ctx.db.query("savingsRecords").withIndex("by_vendor", (q) => q.eq("vendorId", negotiation.vendorId)).first() : null;
    return { negotiation, opportunity, vendor, approval, thread, savings, playbook: vendor ? await currentPlaybook(ctx, vendor) : null, trigger: args.trigger };
  },
});

export const commitLearning = internalMutation({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.optional(v.id("negotiations")), trigger: v.string(), insight: v.string(), ruleChanges: v.any() },
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args.agentRunId, "learning");
    const negotiation = args.negotiationId ? await ctx.db.get(args.negotiationId) : null;
    const vendor = negotiation ? await ctx.db.get(negotiation.vendorId) : null;
    if (!vendor) throw new Error("Learning requires a vendor-scoped negotiation");
    const current = await ensurePlaybook(ctx, vendor);
    const rules = [...(current.version?.rules ?? [])];
    const evidenceRef = negotiation?._id ? String(negotiation._id) : String(run._id);
    for (const change of args.ruleChanges as Array<{ op: "add" | "modify" | "retire"; ruleId: string | null; text: string; kind: "tactic" | "constraint" | "calibration" | "suppression"; confidence: number }>) {
      let index = change.ruleId ? rules.findIndex((rule) => rule.id === change.ruleId) : -1;
      if (index < 0) index = rules.findIndex((rule) => rule.kind === change.kind && tokenOverlap(rule.text, change.text) >= 0.8);
      if (change.op === "retire" && index >= 0) rules[index] = { ...rules[index]!, active: false, provenance: [...new Set([...rules[index]!.provenance, evidenceRef])] };
      else if (index >= 0) rules[index] = { ...rules[index]!, text: change.text, confidence: Math.min(1, Math.max(rules[index]!.confidence, change.confidence)), provenance: [...new Set([...rules[index]!.provenance, evidenceRef])], active: true };
      else if (change.op === "add") rules.push({ id: crypto.randomUUID(), text: change.text, kind: change.kind, confidence: Math.min(0.5, change.confidence), provenance: [evidenceRef], active: true });
    }
    if (rules.filter((rule) => rule.active).length > 25) throw new Error("Playbook cannot exceed 25 active rules");
    const version = (current.version?.version ?? 0) + 1;
    const versionId = await ctx.db.insert("playbookVersions", { playbookId: current.playbook!._id, version, rules, changeSummary: args.insight, authoredBy: "agent:learning" });
    const variance = negotiation ? await ctx.db.query("savingsRecords").withIndex("by_vendor", (q) => q.eq("vendorId", negotiation.vendorId)).first() : null;
    const calibration = args.trigger === "variance" && variance?.variancePct != null
      ? clampCalibration(current.playbook!.estimateCalibration * (1 + variance.variancePct / 100))
      : current.playbook!.estimateCalibration;
    await ctx.db.patch(current.playbook!._id, { currentVersionId: versionId, estimateCalibration: calibration });
    const learningId = await ctx.db.insert("learnings", { trigger: args.trigger as Doc<"learnings">["trigger"], insight: args.insight, evidenceRefs: [evidenceRef], appliedInVersionId: versionId, negotiationId: negotiation?._id });
    await appendEvent(ctx, { type: "playbook.updated", actor: "agent:learning", opportunityId: negotiation?.opportunityId, negotiationId: negotiation?._id, vendorId: vendor._id, agentRunId: run._id, payload: { playbookId: current.playbook!._id, version, changeSummary: args.insight }, summary: `Updated ${vendor.name} playbook to v${version}.` });
    return { learningId, versionId };
  },
});

export const simulatorInput = internalQuery({
  args: { agentRunId: v.id("agentRuns"), negotiationId: v.id("negotiations") },
  handler: async (ctx, args) => {
    await requireRun(ctx, args.agentRunId, "vendor_simulator");
    const negotiation = await ctx.db.get(args.negotiationId);
    if (!negotiation) throw new Error("Negotiation was deleted");
    const vendor = await ctx.db.get(negotiation.vendorId);
    const thread = await ctx.db.query("negotiationMessages").withIndex("by_negotiation", (q) => q.eq("negotiationId", negotiation._id)).order("asc").collect();
    return { negotiation, vendor, thread, settings: await settings(ctx) };
  },
});
