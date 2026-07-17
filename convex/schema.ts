import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  approvalAction,
  contractExtraction,
  emailDraft,
  messageEvaluation,
  negotiationStatus,
  opportunityStatus,
  opportunityType,
  playbookRule,
  researchAlternative,
  researchBenchmarkRange,
  targetOutcome,
  userRole,
  vendorCategory,
  walkAway,
} from "./lib/validators";

export default defineSchema({
  users: defineTable({
    email: v.string(),
    name: v.string(),
    role: userRole,
    lastSeenAt: v.optional(v.number()),
  }).index("by_email", ["email"]),

  vendors: defineTable({
    name: v.string(),
    normalizedName: v.string(),
    domain: v.optional(v.string()),
    category: vendorCategory,
    contactName: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    emailStatus: v.optional(v.union(v.literal("ok"), v.literal("bounced"))),
    annualizedSpend: v.number(),
    lastInvoiceAt: v.optional(v.number()),
    needsReview: v.optional(v.boolean()),
    mergedIntoId: v.optional(v.id("vendors")),
    status: v.union(v.literal("active"), v.literal("archived")),
  })
    .index("by_normalizedName", ["normalizedName"])
    .index("by_category", ["category"])
    .index("by_status", ["status"]),

  contracts: defineTable({
    vendorId: v.id("vendors"),
    fileName: v.string(),
    storageId: v.optional(v.id("_storage")),
    rawText: v.string(),
    status: v.union(v.literal("parsing"), v.literal("parsed"), v.literal("parsed_needs_review"), v.literal("parse_failed")),
    extraction: v.optional(contractExtraction),
    isCurrent: v.boolean(),
    renewalDeadline: v.optional(v.string()),
    renewalWindow: v.optional(v.boolean()),
    humanConfirmedAt: v.optional(v.number()),
  })
    .index("by_vendor", ["vendorId"])
    .index("by_renewalWindow", ["renewalWindow"])
    .index("by_status", ["status"]),

  invoices: defineTable({
    vendorId: v.id("vendors"),
    amountUsd: v.number(),
    periodStart: v.string(),
    periodEnd: v.string(),
    source: v.union(v.literal("import"), v.literal("manual")),
    importId: v.optional(v.id("rawImports")),
    externalRef: v.optional(v.string()),
    memo: v.optional(v.string()),
  })
    .index("by_vendor", ["vendorId"])
    .index("by_vendor_period", ["vendorId", "periodStart"]),

  usageSnapshots: defineTable({
    vendorId: v.id("vendors"),
    snapshotDate: v.string(),
    totalSeats: v.number(),
    activeSeats30d: v.number(),
    importId: v.optional(v.id("rawImports")),
  }).index("by_vendor_date", ["vendorId", "snapshotDate"]),

  rawImports: defineTable({
    kind: v.union(v.literal("invoices"), v.literal("usage")),
    fileName: v.string(),
    uploadedBy: v.id("users"),
    rows: v.array(v.object({
      rowNumber: v.number(),
      data: v.any(),
      status: v.union(v.literal("pending"), v.literal("processed"), v.literal("rejected")),
      rejectReason: v.optional(v.string()),
    })),
    rowCount: v.number(),
    rejectedCount: v.number(),
  }).index("by_kind", ["kind"]),

  opportunities: defineTable({
    vendorId: v.id("vendors"),
    type: opportunityType,
    status: opportunityStatus,
    estimatedAnnualSavingsUsd: v.number(),
    confidence: v.number(),
    evidence: v.array(v.string()),
    rationale: v.string(),
    relatedVendorId: v.optional(v.id("vendors")),
    suppressedUntil: v.optional(v.number()),
    errorInfo: v.optional(v.object({ agent: v.string(), message: v.string(), retriable: v.boolean() })),
    stalledCause: v.optional(v.string()),
  })
    .index("by_status", ["status"])
    .index("by_vendor", ["vendorId"])
    .index("by_vendor_type_status", ["vendorId", "type", "status"]),

  researchBriefs: defineTable({
    opportunityId: v.id("opportunities"),
    alternatives: v.array(researchAlternative),
    benchmarkRange: researchBenchmarkRange,
    leveragePoints: v.array(v.string()),
    risks: v.array(v.string()),
    sourcesNote: v.string(),
    agentRunId: v.id("agentRuns"),
  }).index("by_opportunity", ["opportunityId"]),

  negotiationPlans: defineTable({
    opportunityId: v.id("opportunities"),
    revision: v.number(),
    objective: v.string(),
    targetOutcome,
    walkAway,
    expectedSavingsRangeUsd: v.object({ low: v.number(), high: v.number() }),
    tactics: v.array(v.object({ tactic: v.string(), playbookRuleId: v.union(v.string(), v.null()) })),
    openingEmail: emailDraft,
    followUpEmail: emailDraft,
    riskNotes: v.array(v.string()),
    playbookVersionId: v.id("playbookVersions"),
    agentRunId: v.id("agentRuns"),
  }).index("by_opportunity", ["opportunityId"]),

  approvals: defineTable({
    opportunityId: v.id("opportunities"),
    negotiationId: v.optional(v.id("negotiations")),
    action: approvalAction,
    route: v.union(v.literal("auto"), v.literal("human")),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"), v.literal("expired")),
    draft: emailDraft,
    finalDraft: v.optional(emailDraft),
    editDiff: v.optional(v.string()),
    economics: v.object({ estimatedAnnualImpactUsd: v.number(), confidence: v.number() }),
    decidedBy: v.optional(v.union(v.id("users"), v.literal("auto"))),
    decidedAt: v.optional(v.number()),
    rejectReason: v.optional(v.object({
      code: v.union(v.literal("bad_timing"), v.literal("wrong_target"), v.literal("keep_both"), v.literal("data_wrong"), v.literal("other")),
      text: v.optional(v.string()),
    })),
    expiresAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_opportunity", ["opportunityId"])
    .index("by_negotiation", ["negotiationId"]),

  negotiations: defineTable({
    opportunityId: v.id("opportunities"),
    vendorId: v.id("vendors"),
    status: negotiationStatus,
    planId: v.id("negotiationPlans"),
    paused: v.boolean(),
    followUpCount: v.optional(v.number()),
    lastOutboundAt: v.optional(v.number()),
    lastInboundAt: v.optional(v.number()),
    counterCount: v.optional(v.number()),
    closedOutcome: v.optional(v.union(v.literal("accepted"), v.literal("declined"), v.literal("no_response"), v.literal("cancelled"))),
    zeroThreadUrl: v.optional(v.string()),
  })
    .index("by_status", ["status"])
    .index("by_vendor", ["vendorId"])
    .index("by_opportunity", ["opportunityId"]),

  negotiationMessages: defineTable({
    negotiationId: v.id("negotiations"),
    direction: v.union(v.literal("outbound"), v.literal("inbound")),
    kind: v.optional(v.union(
      v.literal("opening"),
      v.literal("follow_up"),
      v.literal("counter"),
      v.literal("acceptance"),
      v.literal("decline"),
      v.literal("info_reply"),
      v.literal("vendor_reply"),
    )),
    subject: v.string(),
    body: v.string(),
    fromEmail: v.string(),
    toEmail: v.string(),
    messageId: v.string(),
    inReplyTo: v.optional(v.string()),
    resendId: v.optional(v.string()),
    approvalId: v.optional(v.id("approvals")),
    sentAt: v.number(),
    evaluation: v.optional(messageEvaluation),
    blockedByPause: v.optional(v.boolean()),
    needsHumanTriage: v.optional(v.boolean()),
  })
    .index("by_negotiation", ["negotiationId"])
    .index("by_messageId", ["messageId"]),

  savingsRecords: defineTable({
    negotiationId: v.id("negotiations"),
    vendorId: v.id("vendors"),
    baselineAnnualUsd: v.number(),
    agreedTerms: v.string(),
    projectedAnnualSavingsUsd: v.number(),
    verifiedAnnualSavingsUsd: v.optional(v.number()),
    variancePct: v.optional(v.number()),
    status: v.union(v.literal("projected"), v.literal("verified"), v.literal("discrepancy")),
    unverifiable: v.optional(v.boolean()),
    expectedPerInvoiceUsd: v.optional(v.number()),
    verifyingInvoiceIds: v.optional(v.array(v.id("invoices"))),
  })
    .index("by_status", ["status"])
    .index("by_vendor", ["vendorId"]),

  playbooks: defineTable({
    scope: v.union(v.literal("vendor"), v.literal("category")),
    vendorId: v.optional(v.id("vendors")),
    category: v.optional(v.string()),
    currentVersionId: v.optional(v.id("playbookVersions")),
    estimateCalibration: v.number(),
  })
    .index("by_vendor", ["vendorId"])
    .index("by_category", ["category"]),

  playbookVersions: defineTable({
    playbookId: v.id("playbooks"),
    version: v.number(),
    rules: v.array(playbookRule),
    changeSummary: v.string(),
    authoredBy: v.string(),
  }).index("by_playbook_version", ["playbookId", "version"]),

  learnings: defineTable({
    trigger: v.union(v.literal("deal_closed"), v.literal("rejection"), v.literal("variance"), v.literal("human_edit"), v.literal("stall")),
    insight: v.string(),
    evidenceRefs: v.array(v.string()),
    appliedInVersionId: v.optional(v.id("playbookVersions")),
    negotiationId: v.optional(v.id("negotiations")),
  }).index("by_negotiation", ["negotiationId"]),

  agentRuns: defineTable({
    agent: v.string(),
    trigger: v.string(),
    status: v.union(v.literal("running"), v.literal("succeeded"), v.literal("failed"), v.literal("cancelled"), v.literal("validation_failed")),
    opportunityId: v.optional(v.id("opportunities")),
    negotiationId: v.optional(v.id("negotiations")),
    vendorId: v.optional(v.id("vendors")),
    attempt: v.number(),
    inputRefs: v.optional(v.array(v.string())),
    outputRefs: v.optional(v.array(v.string())),
    model: v.optional(v.string()),
    promptTokens: v.optional(v.number()),
    completionTokens: v.optional(v.number()),
    latencyMs: v.optional(v.number()),
    error: v.optional(v.string()),
  })
    .index("by_agent", ["agent"])
    .index("by_status", ["status"])
    .index("by_opportunity", ["opportunityId"]),

  events: defineTable({
    type: v.string(),
    at: v.number(),
    actor: v.string(),
    opportunityId: v.optional(v.id("opportunities")),
    negotiationId: v.optional(v.id("negotiations")),
    vendorId: v.optional(v.id("vendors")),
    approvalId: v.optional(v.id("approvals")),
    agentRunId: v.optional(v.id("agentRuns")),
    payload: v.any(),
    summary: v.string(),
  })
    .index("by_at", ["at"])
    .index("by_opportunity", ["opportunityId"])
    .index("by_negotiation", ["negotiationId"])
    .index("by_vendor", ["vendorId"])
    .index("by_type", ["type"]),

  settings: defineTable({
    autoApproveThreshold: v.number(),
    minOpportunityValue: v.number(),
    followUpDays: v.number(),
    maxFollowUps: v.number(),
    approvalExpiryDays: v.number(),
    renewalRadarDays: v.number(),
    pauseAll: v.boolean(),
    demoMode: v.boolean(),
    orgName: v.string(),
    orgHeadcount: v.number(),
    orgIndustry: v.string(),
    emailTone: v.string(),
    signatureBlock: v.string(),
    approverEmails: v.array(v.string()),
  }),

  notifications: defineTable({
    userId: v.id("users"),
    kind: v.union(v.literal("approval_needed"), v.literal("stalled"), v.literal("discrepancy"), v.literal("triage"), v.literal("system")),
    title: v.string(),
    body: v.string(),
    link: v.optional(v.string()),
    readAt: v.optional(v.number()),
  }).index("by_user_read", ["userId", "readAt"]),
});
