import { describe, expect, it } from "vitest";
import { buildActivity, categoryCounts, collapseRepeats, filterActivity, groupByDay, ruleFor, type AuditInput, type RolloutInput } from "@/lib/hosting/hostingActivity";

const at = (s: string) => new Date(s);
const audit = (id: string, kind: string, createdAt: string, over: Partial<AuditInput> = {}): AuditInput => ({ id, kind, summary: `${kind} summary`, outcome: "ok", actorUserId: "u1", createdAt: at(createdAt), ...over });
const rollout = (id: string, status: string, createdAt: string, over: Partial<RolloutInput> = {}): RolloutInput => ({ id, kind: "release", status, environmentName: "Production", commitSha: "abcdef1234567", branch: "main", createdAt: at(createdAt), triggeredByUserId: "u1", reason: null, ...over });
const names = new Map([["u1", "Dana Owner"]]);

describe("buildActivity", () => {
  it("merges deploys and changes newest first, with people, plain titles and where to open them", () => {
    const list = buildActivity({
      audits: [audit("a1", "hosting.variables_updated", "2026-12-08T05:00:00Z"), audit("a2", "hosting.app_crashed", "2026-12-08T07:00:00Z", { actorUserId: null, outcome: "error" })],
      rollouts: [rollout("r1", "healthy", "2026-12-08T06:00:00Z"), rollout("r2", "failed", "2026-12-08T04:00:00Z", { reason: "Health check failed", triggeredByUserId: "gone" })],
      names, limit: 10,
    });
    expect(list.map((e) => e.id)).toEqual(["a_a2", "r_r1", "a_a1", "r_r2"]);
    expect(list[0]).toMatchObject({ title: "The app crashed", who: "V19", tone: "bad", category: "health", link: { tab: "observability" } });
    expect(list[1]).toMatchObject({ title: "Deployed abcdef1 to Production", who: "Dana Owner", tone: "ok", detail: "From main", link: { tab: "deployments", rolloutId: "r1" } });
    expect(list[2]).toMatchObject({ title: "Changed variables", category: "variables", link: { tab: "environment" } });
    expect(list[3]).toMatchObject({ title: "Deploy of abcdef1 to Production failed", detail: "Health check failed", who: "A former member", tone: "bad" });
  });

  it("names uploads and deploys still running, and cuts at the limit", () => {
    const list = buildActivity({ audits: [], rollouts: [rollout("u", "building", "2026-12-08T06:00:00Z", { kind: "upload", branch: null }), rollout("old", "superseded", "2026-12-01T06:00:00Z")], names, limit: 1 });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Deploying a folder upload to Production", tone: "busy", detail: null, link: { tab: "previews", rolloutId: "u" } });
  });

  it("keeps unknown hosting kinds visible with their own summary", () => {
    expect(ruleFor("hosting.something_new")).toEqual({ category: "settings", title: "Changed the app", tab: null });
    expect(ruleFor("hosting.alert_firing").category).toBe("health");
    const [e] = buildActivity({ audits: [audit("x", "hosting.alert_resolved", "2026-12-08T06:00:00Z", { outcome: "success", actorUserId: null })], rollouts: [], names, limit: 5 });
    expect(e).toMatchObject({ tone: "ok", title: "An alert cleared" });
  });
});

describe("filter, counts and days", () => {
  const list = buildActivity({
    audits: [audit("a1", "hosting.app_scaled", "2026-12-08T05:00:00Z", { summary: "web in Staging: 3 copies" }), audit("a2", "hosting.auto_deploy_on", "2026-12-06T05:00:00Z")],
    rollouts: [rollout("r1", "healthy", "2026-12-07T23:30:00Z", { environmentName: "Staging" })], names, limit: 10,
  });
  it("filters by kind and by every word typed", () => {
    expect(filterActivity(list, "scaling", "").map((e) => e.id)).toEqual(["a_a1"]);
    expect(filterActivity(list, "all", "staging dana").map((e) => e.id)).toEqual(["a_a1", "r_r1"]);
    expect(filterActivity(list, "git", "nothing")).toEqual([]);
    expect(categoryCounts(list)).toMatchObject({ deploys: 1, scaling: 1, git: 1, variables: 0 });
  });
  it("groups by the reader's day", () => {
    const g = groupByDay(list, at("2026-12-08T12:00:00Z"), "UTC");
    expect(g.map((x) => x.label)).toEqual(["Today", "Yesterday", "Sun, Dec 6"]);
    expect(groupByDay(list, at("2026-12-08T12:00:00Z"), "America/Los_Angeles").map((x) => x.label)).toEqual(["Yesterday", "Sat, Dec 5"]);
  });
});

describe("collapseRepeats", () => {
  it("folds back-to-back identical changes on one day, never deploys", () => {
    const list = buildActivity({
      audits: ["05", "04", "03"].map((h, i) => audit(`p${i}`, "hosting.app_placed", `2026-12-08T${h}:00:00Z`)).concat(audit("y", "hosting.app_placed", "2026-12-07T23:00:00Z")),
      rollouts: [rollout("r1", "healthy", "2026-12-08T06:00:00Z"), rollout("r2", "healthy", "2026-12-08T05:30:00Z")], names, limit: 10,
    });
    expect(collapseRepeats(list).map((e) => [e.id, e.repeat])).toEqual([["r_r1", 1], ["r_r2", 1], ["a_p0", 3], ["a_y", 1]]);
  });
});
