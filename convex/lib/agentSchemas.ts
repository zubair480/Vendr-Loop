import { z } from "zod";

const confidence = z.number().min(0).max(1);
const nullableStringField = z.object({ value: z.string().nullable(), confidence, sourceQuote: z.string().max(200).nullable() });
const nullableNumberField = z.object({ value: z.number().nullable(), confidence, sourceQuote: z.string().max(200).nullable() });
const nullableBooleanField = z.object({ value: z.boolean().nullable(), confidence, sourceQuote: z.string().max(200).nullable() });

export const vendorMatchSchema = z.object({
  matches: z.array(z.object({
    raw: z.string(),
    vendorId: z.string().nullable(),
    canonicalName: z.string().min(1),
    category: z.enum(["communication", "devtools", "observability", "design", "crm", "productivity", "cloud", "security", "hr", "finance", "other"]),
    confidence,
  })).max(50),
});

export const contractExtractionSchema = z.object({
  vendorName: nullableStringField,
  acvUsd: nullableNumberField,
  startDate: nullableStringField,
  endDate: nullableStringField,
  autoRenew: nullableBooleanField,
  noticeWindowDays: nullableNumberField,
  seats: nullableNumberField,
  pricePerSeatUsd: nullableNumberField,
  escalatorPct: nullableNumberField,
  paymentTerms: nullableStringField,
  cancellationClause: nullableStringField,
  keyClauses: z.object({
    value: z.array(z.object({ title: z.string(), summary: z.string(), risk: z.enum(["low", "medium", "high"]) })).max(5),
    confidence,
    sourceQuote: z.string().max(200).nullable(),
  }),
});

export const usageAnalysisSchema = z.object({
  opportunities: z.array(z.object({
    type: z.enum(["unused_seats", "renewal_negotiation", "duplicate_tool", "price_benchmark", "plan_downgrade"]),
    estimatedAnnualSavingsUsd: z.number().nonnegative(),
    confidence,
    evidence: z.array(z.string()).min(1),
    rationale: z.string().min(1),
  })),
});

export const researchBriefSchema = z.object({
  alternatives: z.array(z.object({
    name: z.string(),
    indicativePricingUsd: z.number().nonnegative(),
    pricingBasis: z.enum(["benchmark_estimate", "own_history"]),
    switchingCost: z.enum(["low", "medium", "high"]),
    note: z.string(),
  })).min(0).max(4),
  benchmarkRange: z.object({
    lowPctDiscount: z.number().min(0).max(100),
    highPctDiscount: z.number().min(0).max(100),
    basis: z.enum(["benchmark_estimate", "own_history"]),
  }),
  leveragePoints: z.array(z.string()).min(3).max(6),
  risks: z.array(z.string()),
  sourcesNote: z.string(),
});

export const emailDraftSchema = z.object({ subject: z.string().min(1), body: z.string().min(1) });

export const negotiationPlanSchema = z.object({
  objective: z.string(),
  targetOutcome: z.object({
    discountPct: z.number().min(0).max(100).optional(),
    priceUsd: z.number().nonnegative().optional(),
    seats: z.number().int().nonnegative().optional(),
    termMonths: z.number().int().positive().optional(),
  }),
  walkAway: z.object({ minDiscountPct: z.number().min(0).max(100).optional(), maxPriceUsd: z.number().nonnegative().optional() }),
  expectedSavingsRangeUsd: z.object({ low: z.number().nonnegative(), high: z.number().nonnegative() }),
  tactics: z.array(z.object({ tactic: z.string(), playbookRuleId: z.string().nullable() })),
  openingEmail: emailDraftSchema,
  followUpEmail: emailDraftSchema,
  riskNotes: z.array(z.string()),
}).superRefine((value, ctx) => {
  if (value.expectedSavingsRangeUsd.high < value.expectedSavingsRangeUsd.low) {
    ctx.addIssue({ code: "custom", path: ["expectedSavingsRangeUsd", "high"], message: "high must be greater than or equal to low" });
  }
});

export const classificationSchema = z.object({
  classification: z.enum(["offer", "counter_needed", "rejection", "question", "out_of_office", "unrelated"]),
  oooReturnDate: z.string().nullable(),
});

export const evaluationSchema = z.object({
  classification: classificationSchema.shape.classification,
  extractedOffer: z.object({
    discountPct: z.number().min(0).max(100).optional(),
    priceUsd: z.number().nonnegative().optional(),
    termMonths: z.number().int().positive().optional(),
    conditions: z.array(z.string()),
  }).nullable(),
  comparison: z.enum(["better_than_target", "between", "below_walkaway"]).nullable(),
  recommendation: z.enum(["accept", "counter", "decline", "reply_info", "escalate"]),
  draftReply: emailDraftSchema.nullable(),
  reasoning: z.string(),
});

export const normalizedTermsSchema = z.object({
  expectedPerInvoiceUsd: z.number().positive().nullable(),
  period: z.enum(["monthly", "quarterly", "annual"]),
  effectiveFrom: z.string().nullable(),
  assumptions: z.array(z.string()),
});

export const learningSchema = z.object({
  insight: z.string(),
  ruleChanges: z.array(z.object({
    op: z.enum(["add", "modify", "retire"]),
    ruleId: z.string().nullable(),
    text: z.string(),
    kind: z.enum(["tactic", "constraint", "calibration", "suppression"]),
    confidence,
    why: z.string(),
  })).max(3),
});

export const simulatorReplySchema = z.object({ body: z.string().max(2_000) });
