import { describe, expect, it } from "vitest";
import { workspaceProfile, type ProfileInput } from "../workspaceLookup";
import type { CustomerRow } from "../customerList";
import { outreachCandidates, outreachQueue, outreachWeight } from "../outreachQueue";
import { FOUNDER_PAGES } from "../navigation";
import { FEATURES, workspaceFeaturesByOrg, type FeatureId, type FeatureUse, type WorkspaceFeatures } from "../featureAdoption";

const now = new Date("2026-12-05T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

const row = (over: Partial<CustomerRow> = {}): CustomerRow => ({
  organizationId: "org_a", score: 100, band: "healthy", reasons: [], paying: true, tier: "pro", lastActiveAt: ago(1),
  deployments30: 5, aiCalls30: 10, members: 2, createdAt: ago(120), planStatus: "active", paid12mCents: 50_000, ...over,
});

const input = (over: Partial<ProfileInput> = {}): ProfileInput => ({
  organizationId: "org_a",
  plan: { tier: "pro", status: "active", trialEndsAt: null, currentPeriodEndsAt: ago(-20), cancelAtPeriodEnd: false, stripeCustomerId: "cus_1" },
  members: [{ email: "owner@acme.test", name: "Dana Lee", role: "owner", joinedAt: ago(90), accepted: true }],
  invoices: [], deployments: [{ repository: "acme/api", conclusion: "success", status: "completed", at: ago(2) }],
  deployments30: 6, failedDeployments30: 0, aiCalls30: 40, lastActiveAt: ago(2), openIncidents: [], negativeFeedback30: 0, automatic: [], testMode: false,
  payments: [], support: [], ...over,
});
const profile = (over: Partial<ProfileInput> = {}) => workspaceProfile(input(over), now);

describe("reach out today: candidates", () => {
  it("leaves healthy, active accounts out", () => {
    expect(outreachWeight(row(), now)).toBe(0);
  });
  it("ranks a failed payment above a quiet payer above a trial above a quiet free account", () => {
    const ids = outreachCandidates([
      row({ organizationId: "free_quiet", paying: false, tier: "free", planStatus: null, lastActiveAt: ago(40), paid12mCents: 0 }),
      row({ organizationId: "trial", paying: false, planStatus: "trialing", paid12mCents: 0 }),
      row({ organizationId: "quiet_payer", lastActiveAt: ago(20) }),
      row({ organizationId: "past_due", planStatus: "past_due" }),
      row({ organizationId: "healthy" }),
    ], now).ids;
    expect(ids).toEqual(["past_due", "quiet_payer", "trial", "free_quiet"]);
  });
  it("puts the account worth more first within the same signal", () => {
    const ids = outreachCandidates([row({ organizationId: "small", lastActiveAt: ago(20), paid12mCents: 10_000 }), row({ organizationId: "big", lastActiveAt: ago(20), paid12mCents: 400_000 })], now).ids;
    expect(ids).toEqual(["big", "small"]);
  });
  it("counts a paying account that was never active as gone quiet", () => {
    expect(outreachWeight(row({ lastActiveAt: null }), now)).toBeGreaterThanOrEqual(75);
  });
  it("ranks a payer whose use clearly fell just below a quiet payer", () => {
    expect(outreachWeight(row({ paid12mCents: 0, activity: { recent: 5, prior: 40 } }), now)).toBe(70);
    expect(outreachWeight(row({ activity: { recent: 30, prior: 40 } }), now)).toBe(0);
  });
  it("includes a brand-new free workspace that has not started, but not an old one", () => {
    const fresh = row({ paying: false, tier: "free", planStatus: null, lastActiveAt: null, deployments30: 0, createdAt: ago(5), paid12mCents: 0 });
    expect(outreachWeight(fresh, now)).toBe(30);
    expect(outreachWeight({ ...fresh, createdAt: ago(90) }, now)).toBe(0);
  });
  it("reads at most the limit and says how many more show signs", () => {
    const rows = Array.from({ length: 15 }, (_, i) => row({ organizationId: `q${String(i).padStart(2, "0")}`, lastActiveAt: ago(20) }));
    expect(outreachCandidates(rows, now, 12)).toMatchObject({ more: 3 });
    expect(outreachCandidates(rows, now, 12).ids).toHaveLength(12);
  });
});

describe("reach out today: queue", () => {
  it("puts urgent actions first and keeps each with its draft", () => {
    const q = outreachQueue([
      profile({ organizationId: "free", plan: null }),
      profile({ organizationId: "quiet", lastActiveAt: ago(20), deployments30: 0 }),
    ], now);
    expect(q.items.map((x) => [x.organizationId, x.action.id])).toEqual([["quiet", "quiet-paying"], ["free", "upgrade"]]);
    expect(q).toMatchObject({ urgent: 1, drafts: 2 });
    expect(q.items[0].action.draft!.body.startsWith("Hi Dana,")).toBe(true);
  });
  it("leaves out a healthy payer (a reference ask is not a today job) and any action with nowhere to act", () => {
    const q = outreachQueue([profile(), profile({ organizationId: "nobody", lastActiveAt: ago(20), deployments30: 0, members: [] })], now);
    expect(q.items).toEqual([]);
  });
  it("is a page in the console's Today group", () => {
    expect(FOUNDER_PAGES.find((p) => p.href === "/founder/outreach")).toMatchObject({ group: "Today", key: "n" });
  });
});

describe("reach out today: a paying account that stopped a feature", () => {
  const stopped = (): Map<string, WorkspaceFeatures> => {
    const uses = Object.fromEntries(FEATURES.map((f) => [f.id, [] as FeatureUse[]])) as Record<FeatureId, FeatureUse[] | null>;
    uses.secrets = [35, 36, 40, 44].map((d) => ({ org: "org_a", at: ago(d) }));
    uses.flags = [1, 2, 40].map((d) => ({ org: "org_b", at: ago(d) }));
    return workspaceFeaturesByOrg(uses, now);
  };

  it("groups feature use by workspace from one read across all of them", () => {
    const by = stopped();
    expect(by.get("org_a")!.used[0]).toMatchObject({ id: "secrets", last30: 0, prev30: 4 });
    expect(by.get("org_b")!.used[0]).toMatchObject({ id: "flags", last30: 2, prev30: 1 });
    expect(by.has("org_c")).toBe(false);
  });
  it("keeps a feature that could not be read as Not read for every workspace", () => {
    const uses = Object.fromEntries(FEATURES.map((f) => [f.id, [] as FeatureUse[]])) as Record<FeatureId, FeatureUse[] | null>;
    uses.secrets = [{ org: "org_a", at: ago(1) }];
    uses.flags = null;
    expect(workspaceFeaturesByOrg(uses, now).get("org_a")!.notRead).toContain("V19 Flags");
  });
  it("ranks it below falling use and above a trial, and only when paying", () => {
    const by = stopped();
    expect(outreachWeight(row(), now, by.get("org_a"))).toBe(65.5);
    expect(outreachWeight(row({ paying: false, paid12mCents: 0 }), now, by.get("org_a"))).toBe(0);
    expect(outreachWeight(row({ organizationId: "org_b" }), now, by.get("org_b"))).toBe(0);
    expect(outreachCandidates([row(), row({ organizationId: "org_b" })], now, 12, by).ids).toEqual(["org_a"]);
    expect(outreachCandidates([row()], now).ids).toEqual([]);
  });
  it("shows the same stopped-feature action and draft the workspace page shows", () => {
    const q = outreachQueue([profile()], now, 0, { contacted: {} }, stopped());
    expect(q.items[0].action).toMatchObject({ id: "feature-stopped", tone: "urgent", title: "Paying, stopped using V19 Secrets: ask why" });
    expect(q.items[0].action.draft!.subject).toBe("V19 Secrets in V19");
    expect(outreachQueue([profile()], now).items).toEqual([]);
  });
});

describe("reach out today: contacted accounts", () => {
  it("moves an account contacted this week for the same reason out of the to-do list", () => {
    const log = { contacted: { quiet: { at: ago(2), by: "f@x.test", action: "quiet-paying" } } };
    const q = outreachQueue([profile({ organizationId: "free", plan: null }), profile({ organizationId: "quiet", lastActiveAt: ago(20), deployments30: 0 })], now, 0, log);
    expect(q.items.map((x) => x.organizationId)).toEqual(["free"]);
    expect(q.contacted.map((x) => x.organizationId)).toEqual(["quiet"]);
    expect(q).toMatchObject({ urgent: 0, drafts: 1 });
  });
  it("brings it straight back when the reason changes", () => {
    const log = { contacted: { quiet: { at: ago(2), by: "f@x.test", action: "trial" } } };
    const q = outreachQueue([profile({ organizationId: "quiet", lastActiveAt: ago(20), deployments30: 0 })], now, 0, log);
    expect(q.items).toHaveLength(1);
    expect(q.contacted).toEqual([]);
  });
});
