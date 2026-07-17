import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";

const DAY = 86_400_000;
const fixtures: ReadonlyArray<readonly [string, Doc<"vendors">["category"], string, number]> = [
  ["Salesforce", "crm", "salesforce.com", 120000], ["HubSpot", "crm", "hubspot.com", 36000],
  ["Slack", "communication", "slack.com", 48000], ["Microsoft 365", "productivity", "microsoft.com", 84000],
  ["Google Workspace", "productivity", "workspace.google.com", 72000], ["Zoom", "communication", "zoom.us", 105600],
  ["Dropbox", "productivity", "dropbox.com", 18000], ["Box", "productivity", "box.com", 22000],
  ["GitHub", "devtools", "github.com", 42000], ["GitLab", "devtools", "gitlab.com", 30000],
  ["Atlassian", "productivity", "atlassian.com", 54000], ["Asana", "productivity", "asana.com", 24000],
  ["Monday.com", "productivity", "monday.com", 21000], ["Notion", "productivity", "notion.so", 18000],
  ["DocuSign", "productivity", "docusign.com", 26000], ["Adobe", "design", "adobe.com", 66000],
  ["Okta", "security", "okta.com", 78000], ["1Password", "security", "1password.com", 16000],
  ["Datadog", "observability", "datadoghq.com", 144000], ["New Relic", "observability", "newrelic.com", 48000],
  ["Snowflake", "cloud", "snowflake.com", 180000], ["AWS", "cloud", "aws.amazon.com", 420000],
  ["Cloudflare", "security", "cloudflare.com", 36000], ["Zendesk", "communication", "zendesk.com", 60000],
  ["Intercom", "communication", "intercom.com", 42000],
];

const textValue = (value: string | null, quote: string | null = null) => ({ value, confidence: 0.99, sourceQuote: quote });
const numberValue = (value: number | null, quote: string | null = null) => ({ value, confidence: 0.99, sourceQuote: quote });
const boolValue = (value: boolean | null, quote: string | null = null) => ({ value, confidence: 0.99, sourceQuote: quote });

export const seed = mutation({
  args: { secret: v.string(), ownerEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const expected = process.env.SEED_SECRET;
    if (!expected || expected.length < 24 || args.secret !== expected) throw new ConvexError({ code: "FORBIDDEN", message: "Invalid seed secret" });
    const existing = await ctx.db.query("vendors").collect();
    if (existing.length >= fixtures.length) return { existing: true, vendors: existing.length };

    const now = Date.now();
    const email = (args.ownerEmail ?? "demo@vendrloop.dev").trim().toLowerCase();
    let user = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).unique();
    if (!user) {
      const id = await ctx.db.insert("users", { email, name: "Vendr Loop Demo Admin", role: "admin", lastSeenAt: now });
      user = await ctx.db.get(id);
    }
    if (!user) throw new ConvexError({ code: "VALIDATION", message: "Unable to create seed user" });

    if ((await ctx.db.query("settings").first()) === null) {
      await ctx.db.insert("settings", { autoApproveThreshold: 5000, minOpportunityValue: 1000, followUpDays: 3, maxFollowUps: 2, approvalExpiryDays: 3, renewalRadarDays: 120, pauseAll: false, demoMode: true, orgName: "Vendr Loop Demo", orgHeadcount: 120, orgIndustry: "Software", emailTone: "concise and collaborative", signatureBlock: "Dana\nProcurement, Vendr Loop Demo", approverEmails: [email] });
    }

    const vendorIds: Array<Id<"vendors">> = [];
    for (let index = 0; index < fixtures.length; index += 1) {
      const [name, category, domain, annualizedSpend] = fixtures[index]!;
      const vendorId = await ctx.db.insert("vendors", { name, normalizedName: name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), domain, category, contactName: `${name} Account Team`, contactEmail: index === 5 ? "zoom@vendor-sim.vendrloop.dev" : `account@${domain}`, emailStatus: "ok", annualizedSpend, lastInvoiceAt: now - 10 * DAY, status: "active" });
      vendorIds.push(vendorId);
      const end = new Date(now + (index === 5 ? 75 : 180 + index) * DAY).toISOString().slice(0, 10);
      const start = new Date(now - 290 * DAY).toISOString().slice(0, 10);
      const seats = index === 5 ? 120 : 50 + index * 3;
      const pricePerSeat = Number((annualizedSpend / seats / 12).toFixed(2));
      const rawText = `${name} subscription agreement. Annual contract value $${annualizedSpend}. ${seats} seats at $${pricePerSeat} per seat monthly. Term ${start} through ${end}. Auto-renews unless notice is delivered 60 days before expiration.`;
      await ctx.db.insert("contracts", { vendorId, fileName: `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-agreement.txt`, rawText, status: "parsed", isCurrent: true, renewalDeadline: end, renewalWindow: index === 5, humanConfirmedAt: now, extraction: { vendorName: textValue(name, name), acvUsd: numberValue(annualizedSpend, `$${annualizedSpend}`), startDate: textValue(start, start), endDate: textValue(end, end), autoRenew: boolValue(true, "Auto-renews"), noticeWindowDays: numberValue(60, "60 days"), seats: numberValue(seats, `${seats} seats`), pricePerSeatUsd: numberValue(pricePerSeat, `$${pricePerSeat}`), escalatorPct: numberValue(5, "5%"), paymentTerms: textValue("Net 30", "Net 30"), cancellationClause: textValue("60 days written notice", "60 days before expiration"), keyClauses: { value: [{ title: "Auto renewal", summary: "Renews automatically unless timely notice is given.", risk: "medium" }], confidence: 0.99, sourceQuote: "Auto-renews unless notice is delivered 60 days before expiration." } } });
      for (let month = 3; month >= 1; month -= 1) {
        const amountUsd = Number((annualizedSpend / 12 + (3 - month) * annualizedSpend * 0.0025).toFixed(2));
        const periodStart = new Date(Date.UTC(2026, 6 - month, 1)).toISOString().slice(0, 10);
        const periodEnd = new Date(Date.UTC(2026, 7 - month, 0)).toISOString().slice(0, 10);
        await ctx.db.insert("invoices", { vendorId, amountUsd, periodStart, periodEnd, source: "manual", externalRef: `SEED-${index + 1}-${month}` });
      }
      await ctx.db.insert("usageSnapshots", { vendorId, snapshotDate: new Date(now).toISOString().slice(0, 10), totalSeats: seats, activeSeats30d: index === 5 ? 98 : Math.max(1, seats - (index % 8)) });
    }

    const zoomId = vendorIds[5]!;
    const playbookId = await ctx.db.insert("playbooks", { scope: "vendor", vendorId: zoomId, estimateCalibration: 1 });
    const versionId = await ctx.db.insert("playbookVersions", { playbookId, version: 1, authoredBy: "seed", changeSummary: "Seeded Zoom negotiation history", rules: [{ id: "zoom-volume", text: "Lead with seat utilization and request an 18% volume concession.", kind: "tactic", confidence: 0.9, provenance: ["seeded negotiation"], active: true }, { id: "zoom-walkaway", text: "Require at least a 10% effective discount.", kind: "constraint", confidence: 0.85, provenance: ["seeded negotiation"], active: true }] });
    await ctx.db.patch(playbookId, { currentVersionId: versionId });
    for (let offset = 2; offset >= 0; offset -= 1) await ctx.db.insert("events", { type: "auth.login", at: now - offset * DAY, actor: `user:${user._id}`, payload: { email }, summary: `Pomerium login for ${email}.` });
    await ctx.db.insert("events", { type: "seed.completed", at: now, actor: `user:${user._id}`, vendorId: zoomId, payload: { vendors: fixtures.length, contracts: fixtures.length, invoices: fixtures.length * 3 }, summary: "Loaded the deterministic Vendr Loop demo fixture." });
    return { existing: false, vendors: fixtures.length, contracts: fixtures.length, invoices: fixtures.length * 3, loginEvents: 3 };
  },
});
