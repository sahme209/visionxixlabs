import { describe, expect, it } from "vitest";
import {
  buildCertificationReport, campaignProgress, certificationCsv, certificationDigest, checkCampaignInput, checkCompletion, checkItemDecision, type ReportItem,
} from "../accessReviewCampaign";

const now = new Date("2026-12-05T10:00:00Z");
const item = { userId: "u2", role: "operator", decision: "pending" };

describe("checkCampaignInput", () => {
  it("validates name, due date and idle days", () => {
    expect(checkCampaignInput({ name: "Q4" }, now)).toMatchObject({ error: "name_required" });
    expect(checkCampaignInput({ name: "Q4 review", dueAt: "2026-12-01T00:00:00Z" }, now)).toMatchObject({ error: "invalid_due_date" });
    expect(checkCampaignInput({ name: "Q4 review", dueAt: "2028-01-01T00:00:00Z" }, now)).toMatchObject({ error: "invalid_due_date" });
    expect(checkCampaignInput({ name: "Q4 review", unusedDays: 3 }, now)).toMatchObject({ error: "invalid_unused_days" });
    expect(checkCampaignInput({ name: "  Q4   review ", dueAt: "2026-12-31T00:00:00Z" }, now)).toMatchObject({ ok: true, name: "Q4 review", unusedDays: 90 });
  });
});

describe("checkItemDecision", () => {
  const owner = { userId: "u1", role: "owner" };
  it("enforces separation of duties", () => {
    expect(checkItemDecision("open", item, { userId: "u2", role: "admin" }, { decision: "keep" })).toMatchObject({ error: "self_review_refused" });
    expect(checkItemDecision("open", item, { userId: "u3", role: "operator" }, { decision: "keep" })).toMatchObject({ error: "reviewer_not_admin" });
    expect(checkItemDecision("open", { ...item, role: "owner" }, { userId: "u3", role: "admin" }, { decision: "keep" })).toMatchObject({ error: "owner_decision_requires_owner" });
    expect(checkItemDecision("open", item, { userId: "u3", role: "admin" }, { decision: "change", newRole: "owner", note: "promote" })).toMatchObject({ error: "owner_decision_requires_owner" });
    expect(checkItemDecision("completed", item, owner, { decision: "keep" })).toMatchObject({ error: "campaign_not_open" });
  });
  it("needs a note to remove or change, and a different built-in role to change", () => {
    expect(checkItemDecision("open", item, owner, { decision: "revoke" })).toMatchObject({ error: "note_required" });
    expect(checkItemDecision("open", item, owner, { decision: "change", newRole: "operator", note: "x" })).toMatchObject({ error: "invalid_new_role" });
    expect(checkItemDecision("open", item, owner, { decision: "change", newRole: "superuser", note: "x" })).toMatchObject({ error: "invalid_new_role" });
    expect(checkItemDecision("open", item, owner, { decision: "maybe" })).toMatchObject({ error: "invalid_decision" });
    expect(checkItemDecision("open", item, owner, { decision: "keep" })).toEqual({ ok: true, decision: "keep", newRole: null, note: null });
    expect(checkItemDecision("open", item, owner, { decision: "change", newRole: "read_only", note: " left team " })).toEqual({ ok: true, decision: "change", newRole: "read_only", note: "left team" });
  });
});

describe("checkCompletion", () => {
  const completer = { userId: "u9", role: "admin" };
  it("needs every decision and keeps at least one owner", () => {
    expect(checkCompletion("open", [{ userId: "a", role: "owner", decision: "pending" }], ["a"], completer)).toMatchObject({ error: "decisions_pending" });
    expect(checkCompletion("open", [{ userId: "a", role: "owner", decision: "revoke" }], ["a"], completer)).toMatchObject({ error: "would_remove_last_owner" });
    expect(checkCompletion("open", [{ userId: "a", role: "owner", decision: "change", newRole: "admin" }], ["a"], completer)).toMatchObject({ error: "would_remove_last_owner" });
    expect(checkCompletion("open", [{ userId: "a", role: "owner", decision: "revoke" }, { userId: "b", role: "admin", decision: "change", newRole: "owner" }], ["a"], completer)).toEqual({ ok: true });
    expect(checkCompletion("open", [{ userId: "a", role: "owner", decision: "revoke" }], ["a", "late-owner"], completer)).toEqual({ ok: true });
    expect(checkCompletion("open", [], ["a"], { userId: "x", role: "operator" })).toMatchObject({ error: "reviewer_not_admin" });
  });
});

describe("certification report", () => {
  const items: ReportItem[] = [
    { userId: "b", userLabel: "=cmd|calc", role: "operator", customRoleId: null, grantedAt: null, lastActivityAt: null, recommendation: "revoke", reason: "idle", decision: "revoke", newRole: null, decidedByUserId: "a", decidedAt: now.toISOString(), note: "left, team", applyResult: "removed" },
    { userId: "a", userLabel: "ana@example.test", role: "owner", customRoleId: null, grantedAt: null, lastActivityAt: null, recommendation: "keep", reason: "active", decision: "keep", newRole: null, decidedByUserId: "c", decidedAt: now.toISOString(), note: null, applyResult: "kept" },
  ];
  const campaign = { id: "c1", name: "Q4", createdAt: now.toISOString(), createdByUserId: "a", dueAt: null, unusedDays: 90, completedAt: now.toISOString(), completedByUserId: "a" };
  it("sorts items and gives the same digest for the same decisions", () => {
    const r1 = buildCertificationReport({ organizationId: "o", campaign, items });
    const r2 = buildCertificationReport({ organizationId: "o", campaign, items: [...items].reverse() });
    expect(r1.items.map((i) => i.userId)).toEqual(["a", "b"]);
    expect(r1.totals).toMatchObject({ total: 2, keep: 1, revoke: 1, followedRecommendation: 2 });
    expect(certificationDigest(r1)).toBe(certificationDigest(r2));
    expect(certificationDigest(r1)).toMatch(/^[0-9a-f]{64}$/);
    const edited = { ...r1, items: [r1.items[0], { ...r1.items[1], decision: "keep" }] };
    expect(certificationDigest(edited)).not.toBe(certificationDigest(r1));
  });
  it("neutralizes spreadsheet formulas and quotes commas in CSV", () => {
    const csv = certificationCsv(buildCertificationReport({ organizationId: "o", campaign, items }));
    expect(csv).toContain("'=cmd|calc");
    expect(csv).toContain('"left, team"');
  });
  it("counts progress", () => {
    expect(campaignProgress([{ decision: "keep" }, { decision: "pending" }, { decision: "change" }])).toEqual({ total: 3, decided: 2, pending: 1, keep: 1, revoke: 0, change: 1, percent: 66 });
    expect(campaignProgress([])).toMatchObject({ percent: 100 });
  });
});
