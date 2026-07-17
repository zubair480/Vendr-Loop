import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { currentUser, fail, requireApprover } from "./lib/authz";
import { appendEvent } from "./lib/eventing";

export const list = query({
  args: {},
  handler: async (ctx) => {
    await currentUser(ctx);
    const playbooks = await ctx.db.query("playbooks").collect();
    return await Promise.all(playbooks.map(async (playbook) => {
      const version = playbook.currentVersionId ? await ctx.db.get(playbook.currentVersionId) : null;
      const vendor = playbook.vendorId ? await ctx.db.get(playbook.vendorId) : null;
      return { _id: playbook._id, scope: playbook.scope, vendorName: vendor?.name, category: playbook.category, version: version?.version ?? 0, ruleCount: version?.rules.filter((rule) => rule.active).length ?? 0, calibration: playbook.estimateCalibration, lastUpdatedAt: version?._creationTime ?? playbook._creationTime };
    }));
  },
});

export const detail = query({
  args: { playbookId: v.id("playbooks") },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const playbook = await ctx.db.get(args.playbookId);
    if (!playbook?.currentVersionId) fail("NOT_FOUND", "Playbook not found");
    const current = await ctx.db.get(playbook.currentVersionId);
    const versions = await ctx.db.query("playbookVersions").withIndex("by_playbook_version", (q) => q.eq("playbookId", playbook._id)).order("desc").collect();
    return { ...playbook, currentVersion: current, rules: current?.rules ?? [], versions: versions.map((version) => ({ version: version.version, changeSummary: version.changeSummary, authoredBy: version.authoredBy, _creationTime: version._creationTime })) };
  },
});

export const versionDiff = query({
  args: { playbookId: v.id("playbooks"), fromVersion: v.number(), toVersion: v.number() },
  handler: async (ctx, args) => {
    await currentUser(ctx);
    const [from, to] = await Promise.all([
      ctx.db.query("playbookVersions").withIndex("by_playbook_version", (q) => q.eq("playbookId", args.playbookId).eq("version", args.fromVersion)).unique(),
      ctx.db.query("playbookVersions").withIndex("by_playbook_version", (q) => q.eq("playbookId", args.playbookId).eq("version", args.toVersion)).unique(),
    ]);
    if (!from || !to) fail("NOT_FOUND", "Playbook version not found");
    const before = new Map(from.rules.map((rule) => [rule.id, rule]));
    const after = new Map(to.rules.map((rule) => [rule.id, rule]));
    return {
      added: to.rules.filter((rule) => !before.has(rule.id)),
      modified: to.rules.filter((rule) => before.has(rule.id) && JSON.stringify(before.get(rule.id)) !== JSON.stringify(rule)).map((rule) => ({ before: before.get(rule.id)!, after: rule })),
      retired: from.rules.filter((rule) => !after.has(rule.id) || (rule.active && !after.get(rule.id)!.active)),
    };
  },
});

export const revert = mutation({
  args: { playbookId: v.id("playbooks"), toVersion: v.number() },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const playbook = await ctx.db.get(args.playbookId);
    const target = await ctx.db.query("playbookVersions").withIndex("by_playbook_version", (q) => q.eq("playbookId", args.playbookId).eq("version", args.toVersion)).unique();
    if (!playbook || !target) fail("NOT_FOUND", "Playbook version not found");
    const current = playbook.currentVersionId ? await ctx.db.get(playbook.currentVersionId) : null;
    const version = (current?.version ?? 0) + 1;
    const versionId = await ctx.db.insert("playbookVersions", { playbookId: playbook._id, version, rules: target.rules, changeSummary: `Reverted to v${target.version}`, authoredBy: `user:${user._id}` });
    await ctx.db.patch(playbook._id, { currentVersionId: versionId });
    await appendEvent(ctx, { type: "playbook.updated", actor: `user:${user._id}`, vendorId: playbook.vendorId, payload: { playbookId: playbook._id, version, changeSummary: `Reverted to v${target.version}` }, summary: `Reverted playbook to v${target.version} as new v${version}.` });
    return { ok: true };
  },
});

export const editRule = mutation({
  args: { playbookId: v.id("playbooks"), ruleId: v.string(), text: v.optional(v.string()), active: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const user = await requireApprover(ctx);
    const playbook = await ctx.db.get(args.playbookId);
    const current = playbook?.currentVersionId ? await ctx.db.get(playbook.currentVersionId) : null;
    if (!playbook || !current) fail("NOT_FOUND", "Playbook not found");
    const index = current.rules.findIndex((rule) => rule.id === args.ruleId);
    if (index < 0) fail("NOT_FOUND", "Playbook rule not found");
    const rules = [...current.rules];
    rules[index] = { ...rules[index]!, text: args.text?.trim() || rules[index]!.text, active: args.active ?? rules[index]!.active, provenance: [...new Set([...rules[index]!.provenance, `user:${user._id}`])] };
    if (rules.filter((rule) => rule.active).length > 25) fail("VALIDATION", "A playbook cannot exceed 25 active rules");
    const version = current.version + 1;
    const versionId = await ctx.db.insert("playbookVersions", { playbookId: playbook._id, version, rules, changeSummary: `Manually edited rule ${args.ruleId}`, authoredBy: `user:${user._id}` });
    await ctx.db.patch(playbook._id, { currentVersionId: versionId });
    await appendEvent(ctx, { type: "playbook.updated", actor: `user:${user._id}`, vendorId: playbook.vendorId, payload: { playbookId: playbook._id, version, changeSummary: `Manually edited rule ${args.ruleId}` }, summary: `Updated playbook rule in v${version}.` });
    return { ok: true };
  },
});
