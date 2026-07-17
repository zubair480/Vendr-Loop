import { describe, expect, it } from "vitest";
import {
  detectCloudWaste,
  detectDuplicateSoftware,
  detectPriceIncreases,
  detectRenewalDeadlines,
  detectUnusedSeats,
  type SubscriptionInput,
} from "../convex/lib/detection";

const subscription = (overrides: Partial<SubscriptionInput> = {}): SubscriptionInput => ({
  id: "sub-1",
  vendorId: "vendor-1",
  name: "Collaboration Pro",
  category: "collaboration",
  status: "active",
  quantity: 100,
  assignedSeats: 100,
  activeSeats: 60,
  unitPriceCents: 1_000,
  annualCostCents: 1_200_000,
  ...overrides,
});

describe("deterministic savings detection", () => {
  it("calculates unused seat savings proportionally and uses a stable key", () => {
    const result = detectUnusedSeats([subscription()], new Map([["sub-1", 55]]));
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ deterministicKey: "unused_seats:sub-1", annualSavingsCents: 540_000, confidence: 0.96 });
  });

  it("does not flag fully utilized subscriptions", () => {
    expect(detectUnusedSeats([subscription({ activeSeats: 100 })], new Map())).toEqual([]);
  });

  it("uses the lowest-cost overlapping subscription as conservative duplicate savings", () => {
    const result = detectDuplicateSoftware([
      subscription({ id: "sub-b", vendorId: "vendor-b", annualCostCents: 900_000 }),
      subscription({ id: "sub-a", vendorId: "vendor-a", annualCostCents: 400_000 }),
    ]);
    expect(result[0]).toMatchObject({
      deterministicKey: "duplicate_software:collaboration:sub-a,sub-b",
      subscriptionId: "sub-a",
      annualSavingsCents: 400_000,
    });
  });

  it("flags contract price increases only at or above the configured threshold", () => {
    const result = detectPriceIncreases([{
      id: "contract-1",
      vendorId: "vendor-1",
      name: "CRM Agreement",
      status: "active",
      annualValueCents: 1_100_000,
      previousAnnualValueCents: 1_000_000,
      renewalDate: Date.UTC(2026, 9, 1),
    }], 5);
    expect(result[0]).toMatchObject({ deterministicKey: "price_increase:contract-1", annualSavingsCents: 100_000, confidence: 1 });
  });

  it("detects renewals inside the lead window with a ten-percent target", () => {
    const now = Date.UTC(2026, 6, 1);
    const result = detectRenewalDeadlines([{
      id: "contract-2",
      vendorId: "vendor-2",
      name: "Support Agreement",
      status: "active",
      annualValueCents: 2_000_000,
      renewalDate: now + 30 * 86_400_000,
    }], now, 90);
    expect(result[0]).toMatchObject({ deterministicKey: "renewal_deadline:contract-2", annualSavingsCents: 200_000 });
  });

  it("annualizes measured cloud waste using cost-weighted utilization", () => {
    const result = detectCloudWaste([
      { id: "e1", resourceId: "i-123", occurredAt: 1, costCents: 10_000, utilizationPct: 10 },
      { id: "e2", resourceId: "i-123", occurredAt: 2, costCents: 10_000, utilizationPct: 20 },
    ], 25, 30);
    expect(result[0]?.deterministicKey).toBe("cloud_waste:i-123");
    expect(result[0]?.annualSavingsCents).toBe(Math.floor(20_000 * 0.85 * (365 / 30)));
  });
});

