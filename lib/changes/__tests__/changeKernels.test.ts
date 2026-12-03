import { describe, expect, it } from "vitest";
import { approvalsForRisk, localClock, scoreChangeRisk } from "../changeRisk";
import { decideStage, stagePolicyFor } from "../blastRadius";
import { environmentForScope, eventGridToActivityRecord, explainEvent, normalizeEvent } from "../observedChange";

const base = { kind: "config" as const, tier: "prod", blastRadiusPercent: 5, destructive: false, hasRollbackPlan: true, agentInitiated: false, stabilityElevated: false, openIncident: false, localHour: 10, localWeekday: 2 };

describe("change risk", () => {
  it("scores a small production config change medium and a fleet-wide IAM deletion critical", () => {
    expect(scoreChangeRisk(base).level).toBe("medium");
    const r = scoreChangeRisk({ ...base, kind: "iam", destructive: true, blastRadiusPercent: 100, hasRollbackPlan: false });
    expect(r.level).toBe("critical");
    expect(r.reasons).toEqual(expect.arrayContaining(["reaches the whole fleet at once", "no rollback plan", "destructive (deletes or overwrites data or access)"]));
    expect(approvalsForRisk(r.level)).toBe(2);
  });
  it("lets a submitter raise the risk but never lower it", () => {
    const high = { ...base, kind: "database" as const, blastRadiusPercent: 60 };
    expect(scoreChangeRisk(high).level).toBe("high");
    expect(scoreChangeRisk({ ...high, declaredRisk: "low" }).level).toBe("high");
    expect(scoreChangeRisk({ ...base, declaredRisk: "critical" })).toMatchObject({ level: "critical", declaredRaised: true });
  });
  it("counts Friday afternoon and weekends in the environment's time zone", () => {
    expect(scoreChangeRisk({ ...base, localWeekday: 5, localHour: 16 }).reasons).toContain("Friday afternoon");
    expect(localClock(new Date("2026-12-04T21:30:00Z"), "America/New_York")).toEqual({ hour: 16, weekday: 5 });
    expect(localClock(new Date("2026-12-04T21:30:00Z"), "Not/AZone")).toEqual({ hour: 21, weekday: 5 });
  });
});

describe("staged blast radius", () => {
  const prod = stagePolicyFor("prod", []);
  const now = new Date("2026-12-01T12:00:00Z");
  it("stages production by default and lets tags tune or switch it off", () => {
    expect(prod).toEqual({ staged: true, firstStageMaxPercent: 10, bakeMinutes: 15 });
    expect(stagePolicyFor("prod", ["blast-first:25", "bake:60"])).toEqual({ staged: true, firstStageMaxPercent: 25, bakeMinutes: 60 });
    expect(stagePolicyFor("prod", ["blast:off"]).staged).toBe(false);
    expect(stagePolicyFor("dev", []).staged).toBe(false);
  });
  it("refuses a first stage that reaches the whole fleet (the CrowdStrike shape)", () => {
    expect(decideStage({ policy: prod, blastRadiusPercent: 100, priorStages: [], now })).toMatchObject({ ok: false, reason: "first_stage_too_wide" });
    expect(decideStage({ policy: prod, blastRadiusPercent: 5, priorStages: [], now })).toMatchObject({ ok: true, stage: "first" });
  });
  it("widens only after the previous stage baked healthily", () => {
    const applied = { blastRadiusPercent: 5, status: "applied", appliedAt: new Date(now.getTime() - 10 * 60_000), outcomeAt: null };
    expect(decideStage({ policy: prod, blastRadiusPercent: 50, priorStages: [applied], now })).toMatchObject({ ok: false, reason: "bake_time_not_elapsed" });
    expect(decideStage({ policy: prod, blastRadiusPercent: 50, priorStages: [{ ...applied, appliedAt: new Date(now.getTime() - 20 * 60_000) }], now })).toMatchObject({ ok: true, stage: "widen", previousPercent: 5 });
    expect(decideStage({ policy: prod, blastRadiusPercent: 5, priorStages: [{ ...applied, appliedAt: new Date(0) }], now })).toMatchObject({ ok: false, reason: "stage_not_wider" });
    expect(decideStage({ policy: prod, blastRadiusPercent: 50, priorStages: [{ ...applied, status: "halted" }], now })).toMatchObject({ ok: false, reason: "previous_stage_halted" });
    expect(decideStage({ policy: prod, blastRadiusPercent: 50, priorStages: [{ ...applied, status: "allowed", appliedAt: null }], now })).toMatchObject({ ok: false, reason: "previous_stage_not_applied" });
  });
});

describe("bypass detection", () => {
  const trail = { eventID: "e1", eventTime: "2026-12-01T12:00:00Z", eventName: "PutRolePolicy", eventSource: "iam.amazonaws.com", recipientAccountId: "123456789012", readOnly: false, userIdentity: { arn: "arn:aws:sts::123456789012:assumed-role/v19-deploy/gha", sessionContext: { sessionIssuer: { arn: "arn:aws:iam::123456789012:role/v19-deploy" } } }, resources: [{ ARN: "arn:aws:iam::123456789012:role/app" }] };
  it("normalizes CloudTrail, Azure, GCP and Kubernetes change events and drops reads and failures", () => {
    expect(normalizeEvent("aws_cloudtrail", trail)).toMatchObject({ eventId: "e1", scope: "aws-123456789012", action: "iam.amazonaws.com:PutRolePolicy", resource: "arn:aws:iam::123456789012:role/app" });
    expect(normalizeEvent("aws_cloudtrail", { ...trail, eventName: "GetRole", readOnly: true })).toBeNull();
    expect(normalizeEvent("aws_cloudtrail", { ...trail, errorCode: "AccessDenied" })).toBeNull();
    expect(normalizeEvent("azure_activity", { eventDataId: "a1", eventTimestamp: "2026-12-01T12:00:00Z", operationName: { value: "Microsoft.Network/networkSecurityGroups/write" }, status: { value: "Succeeded" }, caller: "ops@bank.example", resourceId: "/subscriptions/ABC-1/resourceGroups/rg/providers/Microsoft.Network/networkSecurityGroups/nsg" })).toMatchObject({ scope: "azure-abc-1", actor: "ops@bank.example" });
    expect(normalizeEvent("azure_activity", { eventDataId: "a2", eventTimestamp: "2026-12-01T12:00:00Z", operationName: { value: "Microsoft.Compute/virtualMachines/read" }, resourceId: "/subscriptions/x/rg" })).toBeNull();
    expect(normalizeEvent("gcp_audit", { insertId: "g1", timestamp: "2026-12-01T12:00:00Z", logName: "projects/p1/logs/cloudaudit.googleapis.com%2Factivity", resource: { labels: { project_id: "P1" } }, protoPayload: { methodName: "v1.compute.firewalls.patch", resourceName: "projects/p1/global/firewalls/fw", authenticationInfo: { principalEmail: "dev@bank.example" } } })).toMatchObject({ scope: "gcp-p1", action: "v1.compute.firewalls.patch" });
    expect(normalizeEvent("kubernetes_audit", { auditID: "k1", stage: "ResponseComplete", verb: "patch", stageTimestamp: "2026-12-01T12:00:00Z", user: { username: "alice" }, objectRef: { resource: "configmaps", namespace: "payments", name: "limits" }, responseStatus: { code: 200 } }, { cluster: "prod-eu" })).toMatchObject({ scope: "k8s-prod-eu", resource: "payments/configmaps/limits" });
    expect(normalizeEvent("kubernetes_audit", { auditID: "k2", verb: "get", stageTimestamp: "2026-12-01T12:00:00Z" }, { cluster: "prod-eu" })).toBeNull();
  });
  it("explains deployer changes during a V19 deployment and flags the same identity outside one", () => {
    const event = normalizeEvent("aws_cloudtrail", trail)!;
    expect(environmentForScope([{ id: "env1", tags: ["cloud:aws-123456789012"] }], event.scope)).toBe("env1");
    const during = [{ kind: "deployment" as const, id: "x1", startedAt: new Date("2026-12-01T11:50:00Z"), endedAt: new Date("2026-12-01T11:58:00Z") }];
    expect(explainEvent({ event, deployerNames: ["v19-deploy"], activity: during })).toMatchObject({ explained: true, by: "deployment", id: "x1" });
    expect(explainEvent({ event, deployerNames: ["v19-deploy"], activity: [] })).toMatchObject({ explained: false });
    expect(explainEvent({ event, deployerNames: [], activity: during })).toMatchObject({ explained: false });
  });
  it("explains a governed change applied by its declared executor", () => {
    const event = normalizeEvent("aws_cloudtrail", trail)!;
    const change = [{ kind: "governed_change" as const, id: "c1", startedAt: new Date("2026-12-01T11:59:00Z"), endedAt: null, executorIdentity: "assumed-role/v19-deploy/gha" }];
    expect(explainEvent({ event, deployerNames: [], activity: change })).toMatchObject({ explained: true, by: "governed_change", id: "c1" });
  });
  it("round 21: a vague executor (a bare word or role name) explains nothing, so a break-glass human isn't whitewashed", () => {
    const event = normalizeEvent("aws_cloudtrail", { ...trail, userIdentity: { arn: "arn:aws:sts::123456789012:assumed-role/BreakGlassHuman/mallory@example.test" } })!;
    for (const executorIdentity of ["assumed-role", "v19-deploy", "BreakGlassHuman", "assumed-role/v19-deploy/gha", "role/v19-deploy"]) {
      const change = [{ kind: "governed_change" as const, id: "c1", startedAt: new Date("2026-12-01T11:59:00Z"), endedAt: null, executorIdentity }];
      expect(explainEvent({ event, deployerNames: [], activity: change })).toMatchObject({ explained: false });
    }
    // The declared role covers that role's own sessions.
    const ok = normalizeEvent("aws_cloudtrail", trail)!;
    expect(explainEvent({ event: ok, deployerNames: [], activity: [{ kind: "governed_change", id: "c1", startedAt: new Date("2026-12-01T11:59:00Z"), endedAt: null, executorIdentity: "arn:aws:iam::123456789012:role/v19-deploy" }] })).toMatchObject({ explained: true });
  });
});

describe("customer round 22: LaunchDarkly audit log", () => {
  it("attributes environment-scoped flag edits to the cloud:ld-<project>-<environment> scope", async () => {
    const { normalizeEvent, explainEvent } = await import("../observedChange");
    const e = normalizeEvent("launchdarkly_audit", { _id: "ld1", date: Date.parse("2026-12-01T12:00:00Z"), kind: "flag", name: "New checkout", member: { email: "dev@payco.test" }, accesses: [{ action: "updateOn", resource: "proj/default:env/production:flag/new-checkout" }], target: { resources: ["proj/default:env/production:flag/new-checkout"] } });
    expect(e).toMatchObject({ eventId: "ld1", actor: "dev@payco.test", action: "launchdarkly:updateOn", resource: "flag/new-checkout", scope: "ld-default-production" });
    expect(normalizeEvent("launchdarkly_audit", { _id: "ld2", date: 1, accesses: [{ action: "updateName" }], target: { resources: ["proj/default"] } })).toBeNull();
    const t = normalizeEvent("launchdarkly_audit", { _id: "ld3", date: Date.parse("2026-12-01T12:00:00Z"), token: { name: "v19-deployer" }, accesses: [{ action: "updateFallthrough" }], target: { resources: ["proj/web;mobile:env/prod:flag/x"] } });
    expect(t).toMatchObject({ actor: "token:v19-deployer", scope: "ld-web-prod" });
    expect(explainEvent({ event: e!, deployerNames: [], activity: [] })).toMatchObject({ explained: false });
  });
});

describe("eventGridToActivityRecord", () => {
  it("maps a ResourceWriteSuccess event so the Azure normalizer attributes it", () => {
    const rec = eventGridToActivityRecord({ id: "e1", eventType: "Microsoft.Resources.ResourceDeleteSuccess", eventTime: "2026-12-01T10:00:00Z", data: { operationName: "Microsoft.Storage/storageAccounts/delete", resourceUri: "/subscriptions/ABC/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/st", subscriptionId: "ABC", authorization: { evidence: { principalId: "spn-1" } } } });
    expect(normalizeEvent("azure_activity", rec)).toMatchObject({ eventId: "e1", actor: "spn-1", scope: "azure-abc", action: "Microsoft.Storage/storageAccounts/delete" });
  });
  it("drops failures, cancels and other event types", () => {
    expect(eventGridToActivityRecord({ eventType: "Microsoft.Resources.ResourceWriteFailure", data: {} })).toBeNull();
    expect(eventGridToActivityRecord({ eventType: "Microsoft.Storage.BlobCreated", data: {} })).toBeNull();
  });
});
