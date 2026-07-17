import { v } from "convex/values";

export const userRole = v.union(v.literal("admin"), v.literal("approver"), v.literal("viewer"));

export const vendorCategory = v.union(
  v.literal("communication"),
  v.literal("devtools"),
  v.literal("observability"),
  v.literal("design"),
  v.literal("crm"),
  v.literal("productivity"),
  v.literal("cloud"),
  v.literal("security"),
  v.literal("hr"),
  v.literal("finance"),
  v.literal("other"),
);

export const opportunityType = v.union(
  v.literal("unused_seats"),
  v.literal("renewal_negotiation"),
  v.literal("duplicate_tool"),
  v.literal("price_benchmark"),
  v.literal("plan_downgrade"),
);

export const opportunityStatus = v.union(
  v.literal("detected"),
  v.literal("planning"),
  v.literal("planned"),
  v.literal("pending_approval"),
  v.literal("approved"),
  v.literal("executing"),
  v.literal("evaluating"),
  v.literal("won"),
  v.literal("verified"),
  v.literal("rejected"),
  v.literal("stalled"),
  v.literal("closed_lost"),
  v.literal("dismissed_low_value"),
  v.literal("error"),
);

export const negotiationStatus = v.union(
  v.literal("draft"),
  v.literal("sent"),
  v.literal("awaiting_vendor"),
  v.literal("following_up"),
  v.literal("vendor_replied"),
  v.literal("evaluating"),
  v.literal("countering"),
  v.literal("accepting"),
  v.literal("declining"),
  v.literal("accepted"),
  v.literal("declined"),
  v.literal("stalled"),
  v.literal("no_response"),
);

export const approvalAction = v.union(
  v.literal("send_opening"),
  v.literal("send_counter"),
  v.literal("accept_offer"),
  v.literal("send_decline"),
  v.literal("send_info_reply"),
);

export const emailDraft = v.object({ subject: v.string(), body: v.string() });

const stringContractValue = v.object({
  value: v.union(v.string(), v.null()),
  confidence: v.number(),
  sourceQuote: v.union(v.string(), v.null()),
});

const numberContractValue = v.object({
  value: v.union(v.number(), v.null()),
  confidence: v.number(),
  sourceQuote: v.union(v.string(), v.null()),
});

const booleanContractValue = v.object({
  value: v.union(v.boolean(), v.null()),
  confidence: v.number(),
  sourceQuote: v.union(v.string(), v.null()),
});

const keyClausesContractValue = v.object({
  value: v.array(v.object({ title: v.string(), summary: v.string(), risk: v.union(v.literal("low"), v.literal("medium"), v.literal("high")) })),
  confidence: v.number(),
  sourceQuote: v.union(v.string(), v.null()),
});

export const contractExtraction = v.object({
  vendorName: stringContractValue,
  acvUsd: numberContractValue,
  startDate: stringContractValue,
  endDate: stringContractValue,
  autoRenew: booleanContractValue,
  noticeWindowDays: numberContractValue,
  seats: numberContractValue,
  pricePerSeatUsd: numberContractValue,
  escalatorPct: numberContractValue,
  paymentTerms: stringContractValue,
  cancellationClause: stringContractValue,
  keyClauses: keyClausesContractValue,
});

export const researchAlternative = v.object({
  name: v.string(),
  indicativePricingUsd: v.number(),
  pricingBasis: v.union(v.literal("benchmark_estimate"), v.literal("own_history")),
  switchingCost: v.union(v.literal("low"), v.literal("medium"), v.literal("high")),
  note: v.string(),
});

export const researchBenchmarkRange = v.object({
  lowPctDiscount: v.number(),
  highPctDiscount: v.number(),
  basis: v.union(v.literal("benchmark_estimate"), v.literal("own_history")),
});

export const targetOutcome = v.object({
  discountPct: v.optional(v.number()),
  priceUsd: v.optional(v.number()),
  seats: v.optional(v.number()),
  termMonths: v.optional(v.number()),
});

export const walkAway = v.object({
  minDiscountPct: v.optional(v.number()),
  maxPriceUsd: v.optional(v.number()),
});

export const messageEvaluation = v.object({
  classification: v.union(
    v.literal("offer"),
    v.literal("counter_needed"),
    v.literal("rejection"),
    v.literal("question"),
    v.literal("out_of_office"),
    v.literal("unrelated"),
  ),
  extractedOffer: v.union(
    v.object({
      discountPct: v.optional(v.number()),
      priceUsd: v.optional(v.number()),
      termMonths: v.optional(v.number()),
      conditions: v.array(v.string()),
    }),
    v.null(),
  ),
  comparison: v.union(
    v.literal("better_than_target"),
    v.literal("between"),
    v.literal("below_walkaway"),
    v.null(),
  ),
  recommendation: v.union(
    v.literal("accept"),
    v.literal("counter"),
    v.literal("decline"),
    v.literal("reply_info"),
    v.literal("escalate"),
  ),
  draftReply: v.union(emailDraft, v.null()),
  reasoning: v.string(),
});

export const playbookRule = v.object({
  id: v.string(),
  text: v.string(),
  kind: v.union(v.literal("tactic"), v.literal("constraint"), v.literal("calibration"), v.literal("suppression")),
  confidence: v.number(),
  provenance: v.array(v.string()),
  active: v.boolean(),
});

export const errorCode = v.union(
  v.literal("UNAUTHENTICATED"),
  v.literal("FORBIDDEN"),
  v.literal("NOT_FOUND"),
  v.literal("INVALID_STATE"),
  v.literal("VALIDATION"),
  v.literal("PAUSED"),
  v.literal("CONFLICT"),
);
