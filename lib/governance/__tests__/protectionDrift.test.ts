// Removing V19's protection in GitHub is itself flagged: from the GitHub audit log, or from V19's daily check.
import { describe, expect, it } from "vitest";
import { explainEvent, normalizeEvent } from "@/lib/changes/observedChange";
import { driftAuditRecord, protectedEnvironments, v19RuleState } from "../protectionDrift";

const delivery = (id: string, at: string, repository = "Acme/API", environment = "production", organizationId = "org_1") => ({ organizationId, deliveryId: id, createdAt: new Date(at), payloadJson: { action: "requested", environment, repository: { full_name: repository } } });

describe("GitHub audit log as a bypass source", () => {
  it("keeps the removal of a deployment protection rule and never explains it", () => {
    const e = normalizeEvent("github_audit", { _document_id: "d1", "@timestamp": Date.parse("2026-12-05T10:00:00Z"), action: "environment.remove_protection_rule", actor: "repo-admin", repo: "acme/api", org: "Acme", environment_name: "production" });
    expect(e).toMatchObject({ provider: "github_audit", action: "github:environment.remove_protection_rule", resource: "acme/api/environments/production", scope: "gh-acme", actor: "repo-admin", weakensProtection: true });
    // Even while a V19 deployment runs, by a deployment identity.
    const x = explainEvent({ event: e!, deployerNames: ["repo-admin"], activity: [{ kind: "deployment", id: "dep_1", startedAt: new Date("2026-12-05T09:59:00Z"), endedAt: null }] });
    expect(x.explained).toBe(false);
    if (!x.explained) expect(x.reason).toContain("removed a deployment protection rule");
  });

  it("keeps an administrator overriding branch protection", () => {
    expect(normalizeEvent("github_audit", { _document_id: "d2", created_at: "2026-12-05T10:00:00Z", action: "protected_branch.policy_override", actor: "admin", repo: "acme/api", name: "main" })).toMatchObject({ resource: "acme/api/branches/main", scope: "gh-acme" });
  });

  it("ignores the rest of the audit log", () => {
    expect(normalizeEvent("github_audit", { _document_id: "d3", "@timestamp": 1, action: "repo.create", actor: "a", repo: "acme/api" })).toBeNull();
    expect(normalizeEvent("github_audit", { _document_id: "d4", "@timestamp": 1, action: "environment.add_protection_rule", actor: "a", repo: "acme/api" })).toBeNull();
    expect(normalizeEvent("github_audit", { action: "environment.delete", repo: "acme/api" })).toBeNull();
  });
});

describe("V19's daily protection check", () => {
  it("knows which environments V19 protects from the newest delivery for each", () => {
    const envs = protectedEnvironments([delivery("a", "2026-12-01T00:00:00Z"), delivery("b", "2026-12-03T00:00:00Z"), delivery("c", "2026-12-02T00:00:00Z", "acme/web", "staging"), { ...delivery("d", "2026-12-04T00:00:00Z"), organizationId: "system" }]);
    expect(envs.map((e) => [e.repository, e.environment, e.lastDeliveryId])).toEqual([["acme/api", "production", "b"], ["acme/web", "staging", "c"]]);
  });

  it("finds the V19 App by its id among the environment's rules", () => {
    const rules = (apps: Array<{ id: number; enabled?: boolean }>) => ({ total_count: apps.length, custom_deployment_protection_rules: apps.map((a) => ({ enabled: a.enabled ?? true, app: { id: a.id, slug: "x" } })) });
    expect(v19RuleState(rules([{ id: 5210569 }]), "5210569")).toBe("present");
    expect(v19RuleState(rules([{ id: 1 }]), "5210569")).toBe("missing");
    expect(v19RuleState(rules([{ id: 5210569, enabled: false }]), "5210569")).toBe("missing");
    expect(v19RuleState({ message: "Not Found" }, "5210569")).toBe("unknown");
    expect(v19RuleState(rules([]), null)).toBe("unknown");
  });

  it("files a missing rule as a GitHub audit record, once per removal", () => {
    const [env] = protectedEnvironments([delivery("b", "2026-12-03T00:00:00Z")]);
    const record = driftAuditRecord(env, new Date("2026-12-05T00:00:00Z"));
    expect(record._document_id).toBe("v19-drift:acme/api:production:b");
    const e = normalizeEvent("github_audit", record);
    expect(e).toMatchObject({ action: "github:v19.protection_rule_missing", resource: "acme/api/environments/production", scope: "gh-acme", weakensProtection: true });
  });
});
