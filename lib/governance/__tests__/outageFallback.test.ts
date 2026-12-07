import { describe, expect, it } from "vitest";
import { changeRecordSigner } from "@/lib/integrations/forgejo/changeRecordSigning";
import {
  buildFallbackRuleText, emergencyDigest, fallbackStep, parseEmergencyReport, parseFallbackRuleInput, signedFallbackRuleFile, verifyFallbackRule,
} from "../outageFallback";

const signer = changeRecordSigner("test-audit-signing-key-0123456789abcdef")!;
const NOW = new Date("2026-12-05T12:00:00Z");
function signed(over: Record<string, unknown> = {}) {
  const text = buildFallbackRuleText({ repositories: ["acme/api"], environments: ["production"], waitMinutes: 30, validDays: 90, ruleId: "ofr_" + "b".repeat(24), organizationId: "org_1", issuedBy: "owner@acme.test", now: NOW, ...over });
  return signedFallbackRuleFile(text, { alg: "Ed25519", keyId: signer.keyId, publicKey: signer.publicKey, value: signer.sign(text) });
}
const ctx = { trustedPublicKey: signer.publicKey, repository: "Acme/API", environment: "production", now: new Date("2026-12-06T00:00:00Z"), organizationId: "org_1" };

describe("owner's fallback form", () => {
  it("normalizes repositories and keeps environments in a fixed order", () => {
    const r = parseFallbackRuleInput({ repositories: "https://github.com/Acme/API.git, acme/web acme/api", environments: ["production", "staging"], waitMinutes: 15 });
    expect(r).toEqual({ ok: true, value: { repositories: ["acme/api", "acme/web"], environments: ["staging", "production"], waitMinutes: 15, validDays: 90 } });
  });
  it.each([
    [{ environments: ["production"] }, "repositories_required"],
    [{ repositories: ["not a repo"], environments: ["production"] }, "invalid_repository"],
    [{ repositories: ["a/b"], environments: [] }, "environments_required"],
    [{ repositories: ["a/b"], environments: ["prod"] }, "invalid_environment"],
    [{ repositories: ["a/b"], environments: ["production"], waitMinutes: 2 }, "invalid_wait_minutes"],
    [{ repositories: ["a/b"], environments: ["production"], waitMinutes: 241 }, "invalid_wait_minutes"],
    [{ repositories: ["a/b"], environments: ["production"], validDays: 91 }, "invalid_valid_days"],
  ])("refuses %j", (input, error) => {
    expect(parseFallbackRuleInput(input)).toEqual({ ok: false, error });
  });
});

describe("signed rule", () => {
  it("is usable for its repository and environment while valid", () => {
    const v = verifyFallbackRule(signed(), ctx);
    expect(v.usable).toBe(true);
    if (v.usable) expect(v.rule).toMatchObject({ waitMinutes: 30, expiresAt: "2027-03-05T12:00:00.000Z" });
  });
  it.each([
    ["another key's signature", () => verifyFallbackRule(signed(), { ...ctx, trustedPublicKey: changeRecordSigner("x".repeat(40))!.publicKey }), "unknown_key"],
    ["an edited rule", () => verifyFallbackRule(signed().replace("\\\"waitMinutes\\\":30", "\\\"waitMinutes\\\":5"), ctx), "invalid_signature"],
    ["an expired rule", () => verifyFallbackRule(signed(), { ...ctx, now: new Date("2027-03-06T00:00:00Z") }), "expired"],
    ["a rule from the future", () => verifyFallbackRule(signed(), { ...ctx, now: new Date("2026-12-05T11:00:00Z") }), "not_yet_valid"],
    ["another workspace", () => verifyFallbackRule(signed(), { ...ctx, organizationId: "org_2" }), "wrong_workspace"],
    ["another repository", () => verifyFallbackRule(signed(), { ...ctx, repository: "acme/web" }), "wrong_repository"],
    ["another environment", () => verifyFallbackRule(signed(), { ...ctx, environment: "staging" }), "wrong_environment"],
    ["garbage", () => verifyFallbackRule("{", ctx), "malformed"],
  ])("refuses %s", (_label, check, reason) => {
    expect(check()).toEqual({ usable: false, reason });
  });
});

describe("gate step", () => {
  const base = { ruleUsable: true, waitMinutes: 30, nowMs: 10_000_000, deadlineMs: 20_000_000 };
  it("allows only after continuous unreachability for the whole wait", () => {
    expect(fallbackStep({ ...base, unreachableSinceMs: base.nowMs - 29 * 60_000 })).toBe("keep_waiting");
    expect(fallbackStep({ ...base, unreachableSinceMs: base.nowMs - 30 * 60_000 })).toBe("allow_as_emergency");
  });
  it("never allows while V19 answers, or without a usable rule", () => {
    expect(fallbackStep({ ...base, unreachableSinceMs: null, nowMs: 30_000_000 })).toBe("stop");
    expect(fallbackStep({ ...base, ruleUsable: false, unreachableSinceMs: 0 })).toBe("keep_waiting");
  });
});

describe("emergency report", () => {
  const report = { rule: signed(), repository: "Acme/API", environment: "production", job: "deploy-api", commit: "a".repeat(40), ref: "refs/heads/main", actor: "dev", runUrl: "https://github.com/acme/api/actions/runs/1", requestId: "", unreachableSince: "2026-12-05T12:00:00Z", allowedAt: "2026-12-05T12:31:00Z", lastError: "HTTP 503", outcome: "succeeded" };
  it("parses the gate's record", () => {
    const r = parseEmergencyReport(report);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ repository: "acme/api", requestId: null, outcome: "succeeded", allowedAt: "2026-12-05T12:31:00.000Z" });
  });
  it.each([["commit", { commit: "main" }], ["environment", { environment: "prod" }], ["allowedAt", { allowedAt: "2026-12-05T11:00:00Z" }], ["outcome", { outcome: "ok" }], ["runUrl", { runUrl: "javascript:alert(1)" }]])("refuses a bad %s", (field, over) => {
    expect(parseEmergencyReport({ ...report, ...over })).toEqual({ ok: false, error: "invalid_report", field });
  });
  it("names one emergency change per run, job, environment and commit", () => {
    const a = emergencyDigest("org_1", { runUrl: report.runUrl, job: "deploy-api", environment: "production", commit: report.commit });
    expect(emergencyDigest("org_1", { runUrl: report.runUrl, job: "deploy-api", environment: "production", commit: report.commit })).toBe(a);
    expect(emergencyDigest("org_2", { runUrl: report.runUrl, job: "deploy-api", environment: "production", commit: report.commit })).not.toBe(a);
  });
});
