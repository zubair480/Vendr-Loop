export type DetectionType =
  | "unused_seats"
  | "duplicate_software"
  | "price_increase"
  | "renewal_deadline"
  | "cloud_waste";

export type DetectionEvidence = {
  kind: string;
  refId?: string;
  description: string;
  amountCents?: number;
};

export type Detection = {
  deterministicKey: string;
  type: DetectionType;
  title: string;
  rationale: string;
  confidence: number;
  annualSavingsCents: number;
  vendorId?: string;
  contractId?: string;
  subscriptionId?: string;
  evidence: DetectionEvidence[];
  expiresAt?: number;
};

export type SubscriptionInput = {
  id: string;
  vendorId: string;
  name: string;
  category: string;
  status: string;
  quantity: number;
  assignedSeats?: number;
  activeSeats?: number;
  unitPriceCents: number;
  annualCostCents: number;
  lastUsageAt?: number;
};

export type ContractInput = {
  id: string;
  vendorId: string;
  name: string;
  status: string;
  annualValueCents: number;
  previousAnnualValueCents?: number;
  renewalDate: number;
};

export type CloudUsageInput = {
  id: string;
  vendorId?: string;
  subscriptionId?: string;
  resourceId: string;
  occurredAt: number;
  costCents: number;
  utilizationPct: number;
};

export function detectUnusedSeats(subscriptions: SubscriptionInput[], activeSubjects: ReadonlyMap<string, number>): Detection[] {
  return subscriptions.flatMap((subscription) => {
    if (subscription.status !== "active") return [];
    const paidSeats = subscription.assignedSeats ?? subscription.quantity;
    if (paidSeats <= 0) return [];
    const observedActiveSeats = activeSubjects.get(subscription.id);
    const activeSeats = Math.min(paidSeats, Math.max(0, observedActiveSeats ?? subscription.activeSeats ?? paidSeats));
    const unusedSeats = paidSeats - activeSeats;
    if (unusedSeats <= 0) return [];
    const annualSavingsCents = Math.floor((subscription.annualCostCents * unusedSeats) / paidSeats);
    if (annualSavingsCents <= 0) return [];
    return [{
      deterministicKey: `unused_seats:${subscription.id}`,
      type: "unused_seats" as const,
      title: `${unusedSeats} unused ${subscription.name} seat${unusedSeats === 1 ? "" : "s"}`,
      rationale: `${activeSeats} of ${paidSeats} paid seats were active during the observation window.`,
      confidence: observedActiveSeats === undefined ? 0.82 : 0.96,
      annualSavingsCents,
      vendorId: subscription.vendorId,
      subscriptionId: subscription.id,
      evidence: [
        { kind: "subscription", refId: subscription.id, description: `${paidSeats} paid seats at an annual cost of ${subscription.annualCostCents} cents`, amountCents: subscription.annualCostCents },
        { kind: "usage", description: `${activeSeats} active seats and ${unusedSeats} unused seats` },
      ],
    }];
  });
}

export function detectDuplicateSoftware(subscriptions: SubscriptionInput[]): Detection[] {
  const byCategory = new Map<string, SubscriptionInput[]>();
  for (const subscription of subscriptions) {
    if (subscription.status !== "active") continue;
    const category = subscription.category.trim().toLocaleLowerCase("en-US");
    const current = byCategory.get(category) ?? [];
    current.push(subscription);
    byCategory.set(category, current);
  }
  const detections: Detection[] = [];
  for (const [category, group] of [...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.annualCostCents - b.annualCostCents || a.id.localeCompare(b.id));
    const removable = sorted[0]!;
    const ids = sorted.map((item) => item.id).sort();
    detections.push({
      deterministicKey: `duplicate_software:${category}:${ids.join(",")}`,
      type: "duplicate_software",
      title: `Overlapping ${category} subscriptions`,
      rationale: `${group.length} active subscriptions are categorized as ${category}; removing the lowest-cost overlap is the conservative savings estimate.`,
      confidence: 0.78,
      annualSavingsCents: removable.annualCostCents,
      vendorId: removable.vendorId,
      subscriptionId: removable.id,
      evidence: sorted.map((item) => ({
        kind: "subscription",
        refId: item.id,
        description: `${item.name}: ${item.annualCostCents} cents annually`,
        amountCents: item.annualCostCents,
      })),
    });
  }
  return detections;
}

export function detectPriceIncreases(contracts: ContractInput[], thresholdPct: number): Detection[] {
  return contracts.flatMap((contract) => {
    if (contract.status !== "active" || !contract.previousAnnualValueCents || contract.previousAnnualValueCents <= 0) return [];
    const increaseCents = contract.annualValueCents - contract.previousAnnualValueCents;
    const increasePct = (increaseCents / contract.previousAnnualValueCents) * 100;
    if (increaseCents <= 0 || increasePct < thresholdPct) return [];
    return [{
      deterministicKey: `price_increase:${contract.id}`,
      type: "price_increase" as const,
      title: `${contract.name} price increased ${increasePct.toFixed(1)}%`,
      rationale: `Annual value increased from ${contract.previousAnnualValueCents} to ${contract.annualValueCents} cents.`,
      confidence: 1,
      annualSavingsCents: increaseCents,
      vendorId: contract.vendorId,
      contractId: contract.id,
      evidence: [
        { kind: "contract", refId: contract.id, description: "Previous annual value", amountCents: contract.previousAnnualValueCents },
        { kind: "contract", refId: contract.id, description: "Current annual value", amountCents: contract.annualValueCents },
      ],
    }];
  });
}

export function detectRenewalDeadlines(contracts: ContractInput[], now: number, leadDays: number): Detection[] {
  const leadMs = leadDays * 24 * 60 * 60 * 1000;
  return contracts.flatMap((contract) => {
    if (contract.status !== "active") return [];
    const timeRemaining = contract.renewalDate - now;
    if (timeRemaining < 0 || timeRemaining > leadMs) return [];
    const daysRemaining = Math.ceil(timeRemaining / (24 * 60 * 60 * 1000));
    return [{
      deterministicKey: `renewal_deadline:${contract.id}`,
      type: "renewal_deadline" as const,
      title: `${contract.name} renews in ${daysRemaining} day${daysRemaining === 1 ? "" : "s"}`,
      rationale: `The renewal is inside the ${leadDays}-day negotiation window.`,
      confidence: 1,
      annualSavingsCents: Math.floor(contract.annualValueCents * 0.1),
      vendorId: contract.vendorId,
      contractId: contract.id,
      expiresAt: contract.renewalDate,
      evidence: [{ kind: "contract", refId: contract.id, description: `Renewal date ${new Date(contract.renewalDate).toISOString()}`, amountCents: contract.annualValueCents }],
    }];
  });
}

export function detectCloudWaste(events: CloudUsageInput[], utilizationThresholdPct: number, observationDays: number): Detection[] {
  const byResource = new Map<string, CloudUsageInput[]>();
  for (const event of events) {
    const group = byResource.get(event.resourceId) ?? [];
    group.push(event);
    byResource.set(event.resourceId, group);
  }
  const annualizationFactor = 365 / Math.max(observationDays, 1);
  const detections: Detection[] = [];
  for (const [resourceId, group] of [...byResource.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const totalCostCents = group.reduce((sum, event) => sum + Math.max(0, event.costCents), 0);
    const weightedUtilization = totalCostCents > 0
      ? group.reduce((sum, event) => sum + event.utilizationPct * Math.max(0, event.costCents), 0) / totalCostCents
      : group.reduce((sum, event) => sum + event.utilizationPct, 0) / group.length;
    if (weightedUtilization >= utilizationThresholdPct || totalCostCents <= 0) continue;
    const wasteRatio = Math.max(0, 1 - weightedUtilization / 100);
    const annualSavingsCents = Math.floor(totalCostCents * wasteRatio * annualizationFactor);
    const representative = group[0]!;
    detections.push({
      deterministicKey: `cloud_waste:${resourceId}`,
      type: "cloud_waste",
      title: `Underutilized cloud resource ${resourceId}`,
      rationale: `Cost-weighted utilization was ${weightedUtilization.toFixed(1)}%, below the ${utilizationThresholdPct}% threshold.`,
      confidence: group.length >= 7 ? 0.94 : 0.8,
      annualSavingsCents,
      vendorId: representative.vendorId,
      subscriptionId: representative.subscriptionId,
      evidence: [
        { kind: "cloud_resource", refId: resourceId, description: `${group.length} observations at ${weightedUtilization.toFixed(1)}% utilization`, amountCents: totalCostCents },
      ],
    });
  }
  return detections;
}

