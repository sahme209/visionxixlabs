import { describe, expect, it } from "vitest";
import { customerList, customerListCsv, daysQuiet, fallingUse, isGoneQuiet, parseFilter, parseSort, stoppedAFeature, withStoppedFeatures, withTags, type CustomerRow } from "../customerList";
import type { WorkspaceFeatures, WorkspaceFeatureUse } from "../featureAdoption";

const row = (id: string, o: Partial<CustomerRow>): CustomerRow => ({
  organizationId: id, score: 100, band: "healthy", reasons: [], paying: false, tier: null, lastActiveAt: null, deployments30: 0, aiCalls30: 0, members: 1,
  createdAt: "2026-01-01T00:00:00.000Z", planStatus: null, paid12mCents: 0, ...o,
});
const rows = [
  row("org_a", { paying: true, tier: "pro", planStatus: "active", score: 40, band: "at_risk", paid12mCents: 5_000, lastActiveAt: "2026-11-01T00:00:00.000Z" }),
  row("org_b", { paying: true, tier: "pro", planStatus: "active", score: 90, paid12mCents: 20_000, lastActiveAt: "2026-12-01T00:00:00.000Z" }),
  row("org_c", { tier: "pro", planStatus: "trialing", band: "new", createdAt: "2026-11-28T00:00:00.000Z" }),
  row("org_d", { score: 60, band: "watch", lastActiveAt: "2026-10-01T00:00:00.000Z" }),
];

const NOW = new Date("2026-12-05T00:00:00.000Z");

describe("customerList", () => {
  it("finds paying workspaces that have gone quiet for 14 days or more", () => {
    const quiet = [...rows, row("org_e", { paying: true, tier: "team", planStatus: "active", paid12mCents: 90_000, lastActiveAt: null }), row("org_f", { paying: true, tier: "pro", planStatus: "active", lastActiveAt: "2026-11-21T12:00:00.000Z" })];
    expect(customerList(quiet, "gone_quiet", "paid", 200, NOW).rows.map((r) => r.organizationId)).toEqual(["org_e", "org_a"]);
    expect(daysQuiet(quiet[0], NOW)).toBe(34);
    expect(daysQuiet(quiet[5], NOW)).toBe(13);
    expect(isGoneQuiet(quiet[5], NOW)).toBe(false);
    expect(isGoneQuiet(quiet[3], NOW)).toBe(false);
  });

  it("puts paying workspaces needing attention first by default and counts every filter", () => {
    const l = customerList(rows, "all", "attention", 200, NOW);
    expect(l.rows.map((r) => r.organizationId)).toEqual(["org_a", "org_b", "org_d", "org_c"]);
    expect(l.counts).toEqual({ all: 4, paying: 2, at_risk: 1, watch: 1, new: 1, trial: 1, gone_quiet: 1, usage_falling: 0, usage_rising: 0, free_active: 0, feature_stopped: 0, never_active: 1 });
  });

  it("filters and sorts by money, activity and age", () => {
    expect(customerList(rows, "paying", "paid").rows.map((r) => r.organizationId)).toEqual(["org_b", "org_a"]);
    expect(customerList(rows, "all", "active").rows.map((r) => r.organizationId)).toEqual(["org_b", "org_a", "org_d", "org_c"]);
    expect(customerList(rows, "all", "newest").rows[0].organizationId).toBe("org_c");
    expect(customerList(rows, "never_active", "attention").rows.map((r) => r.organizationId)).toEqual(["org_c"]);
    expect(customerList(rows, "all", "attention", 2)).toMatchObject({ shown: 2, total: 4 });
  });

  it("finds paying, still-active workspaces whose use clearly fell", () => {
    const active = "2026-12-04T00:00:00.000Z";
    const list = [
      row("org_drop", { paying: true, planStatus: "active", lastActiveAt: active, paid12mCents: 30_000, activity: { recent: 12, prior: 60 } }),
      row("org_noise", { paying: true, planStatus: "active", lastActiveAt: active, activity: { recent: 4, prior: 10 } }),
      row("org_free", { lastActiveAt: active, activity: { recent: 2, prior: 80 } }),
      row("org_quiet", { paying: true, planStatus: "active", lastActiveAt: "2026-10-01T00:00:00.000Z", activity: { recent: 0, prior: 80 } }),
      row("org_unread", { paying: true, planStatus: "active", lastActiveAt: active }),
    ];
    const l = customerList(list, "usage_falling", "paid", 200, NOW);
    expect(l.rows.map((r) => r.organizationId)).toEqual(["org_drop"]);
    expect(fallingUse(list[0], NOW)).toMatchObject({ changePct: -80, falling: true });
    expect(fallingUse(list[3], NOW)).toBeNull();
    const csv = customerListCsv(l).trimEnd().split("\r\n");
    expect(csv[1]).toContain(",12,60,,,,2026-12-04,");
  });

  it("finds paying, still-active workspaces that stopped a feature, and names it in the CSV", () => {
    const active = "2026-12-04T00:00:00.000Z";
    const use = (o: Partial<WorkspaceFeatureUse>): WorkspaceFeatureUse => ({ id: "secrets", label: "V19 Secrets", what: "secret reads", last30: 0, prev30: 5, lastAt: "2026-10-30T00:00:00.000Z", ...o });
    const feats = (used: WorkspaceFeatureUse[]): WorkspaceFeatures => ({ used, unused: [], notRead: [] });
    const list = [
      row("org_stop", { paying: true, planStatus: "active", lastActiveAt: active }),
      row("org_still", { paying: true, planStatus: "active", lastActiveAt: active }),
      row("org_free", { lastActiveAt: active }),
      row("org_quiet", { paying: true, planStatus: "active", lastActiveAt: "2026-10-01T00:00:00.000Z" }),
      row("org_none", { paying: true, planStatus: "active", lastActiveAt: active }),
    ];
    const byOrg = new Map([["org_stop", feats([use({})])], ["org_still", feats([use({ last30: 2 })])], ["org_free", feats([use({})])], ["org_quiet", feats([use({})])]]);
    const withF = withStoppedFeatures(list, byOrg);
    expect(withF[0].stoppedFeature).toEqual({ label: "V19 Secrets", prev30: 5, lastAt: "2026-10-30T00:00:00.000Z" });
    expect(withF[1].stoppedFeature).toBeUndefined();
    expect(withF[4]).toBe(list[4]);
    expect(stoppedAFeature(withF[2], NOW)).toBe(false);
    expect(stoppedAFeature(withF[3], NOW)).toBe(false);
    const l = customerList(withF, "feature_stopped", "paid", 200, NOW, true);
    expect(l.rows.map((r) => r.organizationId)).toEqual(["org_stop"]);
    expect(l).toMatchObject({ featuresRead: true, counts: { feature_stopped: 1 } });
    expect(customerListCsv(l).split("\r\n")[1]).toContain(",V19 Secrets,,,2026-12-04,");
    expect(withF[1].topFeature).toEqual({ label: "V19 Secrets", last30: 2 });
    expect(withF[0].topFeature).toBeUndefined();
    expect(customerListCsv(customerList(withF, "all", "paid", 200, NOW, true))).toContain(",V19 Secrets,,,2026-12-04,");
    expect(customerList(list, "feature_stopped", "paid", 200, NOW).featuresRead).toBe(false);
  });

  it("falls back to safe defaults for unknown address values", () => {
    expect(parseFilter("drop table")).toBe("all");
    expect(parseFilter("constructor")).toBe("all");
    expect(parseFilter("trial")).toBe("trial");
    expect(parseSort(undefined)).toBe("attention");
    expect(parseSort("toString")).toBe("attention");
  });

  it("exports the same rows as CSV, quoting commas and neutralising formula-looking text", () => {
    const csv = customerListCsv(customerList([...rows, row("org_e", { reasons: ["=HYPERLINK(1)", "Quiet, 40 days"] })], "all", "paid"));
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe("Workspace id,Health,Score,Why,Plan,Plan status,Paying,Members,\"Paid, 12 months (USD)\",\"Deployments, 30 days\",\"AI calls, 30 days\",\"Activity, last 28 days\",\"Activity, 28 days before\",Stopped feature,\"Most used feature, 30 days\",Tags,Last active,Joined");
    expect(lines[1]).toBe("org_b,Healthy,90,,pro,active,yes,1,200.00,0,0,,,,,,2026-12-01,2026-01-01");
    expect(lines).toContain("org_c,New,,,pro,trialing,no,1,0.00,0,0,,,,,,never,2026-11-28");
    expect(lines.find((l) => l.startsWith("org_e"))).toContain("\"'=HYPERLINK(1); Quiet, 40 days\"");
    expect(lines).toHaveLength(6);
  });
});

describe("tags", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const base = [row("ws_a", {}), row("ws_b", {}), row("ws_c", {})];
  const tagged = withTags(base, { ws_a: { tags: ["design-partner", "bank"] }, ws_b: { tags: ["bank"] } });
  it("puts each account's tags on its row and none on others", () => {
    expect(tagged.map((r) => r.tags)).toEqual([["design-partner", "bank"], ["bank"], []]);
  });
  it("narrows the list to one tag on top of the filter, and keeps the counts", () => {
    const l = customerList(tagged, "all", "newest", 200, now, false, { tag: "bank", tags: [{ tag: "bank", accounts: 2 }] });
    expect(l.rows.map((r) => r.organizationId).sort()).toEqual(["ws_a", "ws_b"]);
    expect(l.tag).toBe("bank");
    expect(l.counts.all).toBe(3);
  });
  it("puts tags in the CSV", () => {
    const csv = customerListCsv(customerList(tagged, "all", "newest", 200, now, false, { tag: "design-partner" }));
    expect(csv.split("\r\n")[0]).toContain("Tags");
    expect(csv).toContain("design-partner bank");
  });
});
