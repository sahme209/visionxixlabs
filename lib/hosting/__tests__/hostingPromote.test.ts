import { describe, expect, it } from "vitest";
import { gateRefusalSentence, orderEnvironments, planRefusalSentence, planRelease, type EnvStanding } from "@/lib/hosting/hostingPromote";

const live = (sha: string, executionId: string | null = `exe_${sha}`, branch: string | null = "main") => ({ releaseId: `rel_${sha}`, executionId, commitSha: sha.padEnd(40, "0"), branch });
const envs: EnvStanding[] = [
  { id: "env_dev", slug: "dev", name: "Development", tier: "dev", live: live("ccc") },
  { id: "env_prod", slug: "production", name: "Production", tier: "prod", live: live("aaa") },
  { id: "env_stage", slug: "staging", name: "Staging", tier: "stage", live: live("bbb") },
];

describe("planRelease — promote", () => {
  it("promotes from the nearest environment below the target by default", () => {
    const r = planRelease(envs, { kind: "promote", to: "production", from: null });
    expect(r).toEqual({ ok: true, plan: { kind: "promote", environmentId: "env_prod", environmentName: "Production", ref: "main", promotedFromExecutionId: "exe_bbb", commitSha: "bbb".padEnd(40, "0"), fromName: "Staging" } });
  });

  it("skips environments below with nothing live", () => {
    const r = planRelease([...envs.filter((e) => e.id !== "env_stage"), { ...envs[2], live: null }], { kind: "promote", to: "Production", from: null });
    expect(r.ok && r.plan.fromName).toBe("Development");
  });

  it("uses a named source and matches slug, name or id", () => {
    const r = planRelease(envs, { kind: "promote", to: "env_prod", from: "Development" });
    expect(r.ok && r.plan.promotedFromExecutionId).toBe("exe_ccc");
  });

  it("refuses the same environment, unknown environments and nothing below", () => {
    expect(planRelease(envs, { kind: "promote", to: "staging", from: "staging" })).toMatchObject({ ok: false, error: "same_environment" });
    expect(planRelease(envs, { kind: "promote", to: "qa", from: null })).toMatchObject({ ok: false, error: "environment_not_found", environment: "qa" });
    expect(planRelease(envs, { kind: "promote", to: "production", from: "qa" })).toMatchObject({ ok: false, error: "source_environment_not_found" });
    expect(planRelease(envs, { kind: "promote", to: "dev", from: null })).toMatchObject({ ok: false, error: "nothing_to_promote" });
  });

  it("refuses a source with no live deploy, no branch, or a target already running it", () => {
    const noExec = envs.map((e) => (e.id === "env_stage" ? { ...e, live: live("bbb", null) } : e));
    expect(planRelease(noExec, { kind: "promote", to: "production", from: "staging" })).toMatchObject({ ok: false, error: "nothing_live", environment: "Staging" });
    const tag = envs.map((e) => (e.id === "env_stage" ? { ...e, live: live("bbb", "exe_b", null) } : e));
    expect(planRelease(tag, { kind: "promote", to: "production", from: null })).toMatchObject({ ok: false, error: "no_branch" });
    const same = envs.map((e) => (e.id === "env_prod" ? { ...e, live: live("bbb") } : e));
    expect(planRelease(same, { kind: "promote", to: "production", from: null })).toMatchObject({ ok: false, error: "already_live", commitSha: "bbb".padEnd(40, "0") });
  });
});

describe("planRelease — redeploy", () => {
  it("redeploys the branch live there, or the one named", () => {
    expect(planRelease(envs, { kind: "redeploy", environment: "staging", ref: null })).toEqual({ ok: true, plan: { kind: "redeploy", environmentId: "env_stage", environmentName: "Staging", ref: "main" } });
    expect(planRelease(envs, { kind: "redeploy", environment: "staging", ref: "release/2" })).toMatchObject({ ok: true, plan: { ref: "release/2" } });
  });

  it("refuses when nothing is live and no branch is named, and odd refs", () => {
    const empty = envs.map((e) => ({ ...e, live: null }));
    expect(planRelease(empty, { kind: "redeploy", environment: "staging", ref: null })).toMatchObject({ ok: false, error: "nothing_live" });
    expect(planRelease(envs, { kind: "redeploy", environment: "staging", ref: "a..b" })).toMatchObject({ ok: false, error: "no_branch" });
    expect(planRelease(envs, { kind: "redeploy", environment: " ", ref: null })).toMatchObject({ ok: false, error: "environment_required" });
  });
});

describe("sentences", () => {
  it("orders production first", () => {
    expect(orderEnvironments(envs).map((e) => e.slug)).toEqual(["production", "staging", "dev"]);
  });

  it("explains refusals plainly, never with codes", () => {
    expect(planRefusalSentence("already_live", "Production", "bbb1234567")).toBe("Production already runs bbb1234; nothing to promote.");
    const plan = { kind: "promote" as const, environmentId: "env_prod", environmentName: "Production", ref: "main", promotedFromExecutionId: "exe_bbb", commitSha: "bbb1234567", fromName: "Staging" };
    expect(gateRefusalSentence("deploy_approval_required", plan, { requiredApprovals: 2 })).toBe("Production needs 2 approvals for bbb1234. Approvers were asked in V19 → Deployments → Approvals; you can't approve your own key's deploy.");
    expect(gateRefusalSentence("branch_policy_promotion_commit_mismatch", plan)).toContain("main has moved on since bbb1234 went live in Staging");
    expect(gateRefusalSentence("something_else", plan)).toBeNull();
  });
});
