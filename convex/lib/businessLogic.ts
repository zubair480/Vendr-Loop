export type ApprovalAction = "send_opening" | "send_counter" | "accept_offer" | "send_decline" | "send_info_reply";
export type OpportunityStatus =
  | "detected" | "planning" | "planned" | "pending_approval" | "approved" | "executing" | "evaluating"
  | "won" | "verified" | "rejected" | "stalled" | "closed_lost" | "dismissed_low_value" | "error";
export type NegotiationStatus =
  | "draft" | "sent" | "awaiting_vendor" | "following_up" | "vendor_replied" | "evaluating"
  | "countering" | "accepting" | "declining" | "accepted" | "declined" | "stalled" | "no_response";

export function normalizeVendorName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function clampCalibration(value: number): number {
  return Math.min(1.5, Math.max(0.5, roundMoney(value)));
}

export function routeApproval(input: {
  action: ApprovalAction;
  estimatedAnnualImpactUsd: number;
  confidence: number;
  autoApproveThreshold: number;
  pauseAll: boolean;
}): "auto" | "human" {
  if (input.action === "accept_offer" || input.pauseAll) return "human";
  const nonBindingAutoAction = input.action === "send_opening" || input.action === "send_info_reply";
  return nonBindingAutoAction && input.estimatedAnnualImpactUsd < input.autoApproveThreshold && input.confidence >= 0.8
    ? "auto"
    : "human";
}

export function unusedSeatMetrics(totalSeats: number, activeSeats: number, pricePerSeatUsd: number) {
  const total = Math.max(0, Math.trunc(totalSeats));
  const active = Math.min(total, Math.max(0, Math.trunc(activeSeats)));
  const unusedSeats = total - active;
  return {
    utilizationPct: total === 0 ? 0 : roundMoney((active / total) * 100),
    unusedSeats,
    unusedSeatAnnualCostUsd: roundMoney(unusedSeats * Math.max(0, pricePerSeatUsd) * 12),
  };
}

export function invoiceSlope(amountsOldestFirst: number[]): number | null {
  if (amountsOldestFirst.length < 3) return null;
  const values = amountsOldestFirst.slice(-3);
  return roundMoney((values[2]! - values[0]!) / 2);
}

export function applyOpportunityPolicy(value: number, calibration: number, minimum: number) {
  const estimatedAnnualSavingsUsd = roundMoney(Math.max(0, value) * clampCalibration(calibration));
  return {
    estimatedAnnualSavingsUsd,
    status: estimatedAnnualSavingsUsd < minimum ? "dismissed_low_value" as const : "detected" as const,
  };
}

export function renewalDeadline(endDate: string, noticeWindowDays: number): string | null {
  const end = Date.parse(endDate);
  if (!Number.isFinite(end)) return null;
  return new Date(end - Math.max(0, Math.trunc(noticeWindowDays)) * 86_400_000).toISOString().slice(0, 10);
}

export function isRenewalWindow(deadline: string | undefined, radarDays: number, now = Date.now()): boolean {
  if (!deadline) return false;
  const at = Date.parse(deadline);
  return Number.isFinite(at) && at >= now && at <= now + Math.max(0, radarDays) * 86_400_000;
}

export function compareInvoice(expectedUsd: number, actualUsd: number) {
  if (expectedUsd <= 0) return { status: "discrepancy" as const, variancePct: 0 };
  const variancePct = roundMoney(((actualUsd - expectedUsd) / expectedUsd) * 100);
  return { status: actualUsd <= expectedUsd * 1.03 ? "verified" as const : "discrepancy" as const, variancePct };
}

export function tokenOverlap(left: string, right: string): number {
  const tokens = (value: string) => new Set(value.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const a = tokens(left);
  const b = tokens(right);
  if (a.size === 0 || b.size === 0) return 0;
  const intersection = [...a].filter((token) => b.has(token)).length;
  return intersection / Math.max(a.size, b.size);
}

export const OPPORTUNITY_TRANSITIONS: Record<OpportunityStatus, readonly OpportunityStatus[]> = {
  detected: ["planning", "dismissed_low_value"],
  planning: ["planned", "error"],
  planned: ["pending_approval"],
  pending_approval: ["approved", "rejected", "stalled"],
  approved: ["executing"],
  executing: ["evaluating", "stalled"],
  evaluating: ["executing", "won", "stalled", "closed_lost"],
  won: ["verified"],
  verified: [],
  rejected: [],
  stalled: ["executing", "closed_lost"],
  closed_lost: [],
  dismissed_low_value: [],
  error: ["planning"],
};

export const NEGOTIATION_TRANSITIONS: Record<NegotiationStatus, readonly NegotiationStatus[]> = {
  draft: ["sent"],
  sent: ["awaiting_vendor"],
  awaiting_vendor: ["vendor_replied", "following_up"],
  following_up: ["awaiting_vendor", "stalled"],
  vendor_replied: ["evaluating"],
  evaluating: ["countering", "accepting", "declining", "awaiting_vendor"],
  countering: ["awaiting_vendor"],
  accepting: ["accepted"],
  declining: ["declined"],
  accepted: [],
  declined: [],
  stalled: ["awaiting_vendor", "no_response"],
  no_response: [],
};

export function canTransitionOpportunity(from: OpportunityStatus, to: OpportunityStatus): boolean {
  return OPPORTUNITY_TRANSITIONS[from].includes(to);
}

export function canTransitionNegotiation(from: NegotiationStatus, to: NegotiationStatus): boolean {
  return NEGOTIATION_TRANSITIONS[from].includes(to);
}
