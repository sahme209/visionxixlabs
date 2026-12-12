import { describe, expect, it } from "vitest";
import {
  conditionLines, decideEndReason, evaluateHandoff, handoffApprovalNote, handoffLine, newRiskSince, overStandingLimits, parseLimits,
  requestGrantRefusal, roomForHandoffApproval, standingCovers, standingGrantRefusal,
  type HandoffFacts, type RiskPicture,
} from "../handoffKernel";

const allGood: HandoffFacts = {
  checks: { total: 3, passed: 3, failed: 0, missing: 0 },
  guard: { verdict: "clear", why: null },
  watch: { services: 2, failing: [], degraded: [] },
  window: { open: true },
  risk: { newRisk: [], overLimit: [] },
};

const pic = (over: Partial<RiskPicture> = {}): RiskPicture => ({
  apps: [{ id: "a1", name: "checkout", liveCommit: "aaaaaaa1" }],
  customers: [{ key: "region", value: "us" }],
  secrets: [{ name: "DB_URL" }],
  code: { state: "read", files: 4, rollback: "likely_clean" },
  history: [{ id: "h1", outcome: "clean", incidents: [] }],
  ...over,
});

describe("evaluateHandoff", () => {
  it("approves only when every condition holds or doesn't apply", () => {
    const v = evaluateHandoff(allGood);
    expect(v.act).toBe("approve");
    expect(v.conditions.map((c) => c.key)).toEqual(["approver", "checks", "guard", "watch", "window", "risk"]);
    expect(evaluateHandoff({ ...allGood, guard: null, watch: { services: 0, failing: [], degraded: [] }, checks: { total: 0, passed: 0, failed: 0, missing: 0 } }).act).toBe("approve");
  });

  it("waits while checks run or fail, and says how many", () => {
    const running = evaluateHandoff({ ...allGood, checks: { total: 3, passed: 2, failed: 0, missing: 1 } });
    expect(running.act).toBe("wait");
    expect(running.act === "wait" && running.headline).toContain("2 of 3 checks passed");
    expect(evaluateHandoff({ ...allGood, checks: { total: 3, passed: 2, failed: 1, missing: 0 } }).act).toBe("wait");
  });

  it("waits for a guard hold, a failing or degraded Watch service and a closed window", () => {
    expect(evaluateHandoff({ ...allGood, guard: { verdict: "blocked", why: "Watch is failing checkout." } }).act).toBe("wait");
    expect(evaluateHandoff({ ...allGood, watch: { services: 1, failing: ["checkout"], degraded: [] } }).act).toBe("wait");
    expect(evaluateHandoff({ ...allGood, watch: { services: 1, failing: [], degraded: ["api"] } }).act).toBe("wait");
    const frozen = evaluateHandoff({ ...allGood, window: { open: false, reason: "freeze", freezeReason: "Year end", nextOpen: "Mon, Jan 5" } });
    expect(frozen.act === "wait" && frozen.headline).toContain("Year end");
  });

  it("never approves on a fact it couldn't read", () => {
    for (const unknown of [{ checks: null }, { guard: "unreadable" as const }, { watch: null }, { window: null }, { risk: null }, { guard: { verdict: "unknown" as const, why: null } }]) {
      const v = evaluateHandoff({ ...allGood, ...unknown });
      expect(v.act).toBe("wait");
      expect(v.act === "wait" && v.headline).toMatch(/^Not known yet/);
    }
  });

  it("hands it back when the risk grew, even if everything else holds", () => {
    const v = evaluateHandoff({ ...allGood, risk: { newRisk: ["A release here went badly since you handed it over (rolled back)."], overLimit: [] } });
    expect(v.act).toBe("back");
    // A hand-back outranks a wait: the person needs to look again.
    expect(evaluateHandoff({ ...allGood, checks: null, risk: { newRisk: [], overLimit: ["Too big."] } }).act).toBe("back");
  });
});

describe("granting", () => {
  const base = { switchOn: true, userId: "u2", mayApprove: true, freshTap: false, note: "Reviewed it", alreadyHanded: false, now: new Date("2026-12-08T12:00:00Z"),
    request: { kind: "deploy", status: "pending", requestedBy: "u1", repositoryFullName: "github:acme/checkout", expiresAt: new Date("2026-12-09T12:00:00Z"), approvals: [] as Array<{ userId: string }> } };

  it("allows an approver to hand over someone else's waiting deploy", () => {
    expect(requestGrantRefusal(base)).toBeNull();
  });

  it("refuses one's own request, bypasses, merges, governed changes and fresh-tap environments", () => {
    expect(requestGrantRefusal({ ...base, userId: "u1" })).toBe("own_request");
    expect(requestGrantRefusal({ ...base, request: { ...base.request, kind: "bypass" } })).toBe("deploys_only");
    expect(requestGrantRefusal({ ...base, request: { ...base.request, kind: "merge" } })).toBe("deploys_only");
    expect(requestGrantRefusal({ ...base, request: { ...base.request, repositoryFullName: "change:secret" } })).toBe("not_a_commit");
    expect(requestGrantRefusal({ ...base, freshTap: true })).toBe("fresh_tap_required");
  });

  it("refuses when switched off, not an approver, already approved, already handed, no reason, or no longer waiting", () => {
    expect(requestGrantRefusal({ ...base, switchOn: false })).toBe("handoffs_off");
    expect(requestGrantRefusal({ ...base, mayApprove: false })).toBe("not_an_approver");
    expect(requestGrantRefusal({ ...base, request: { ...base.request, approvals: [{ userId: "u2" }] } })).toBe("already_approved_by_you");
    expect(requestGrantRefusal({ ...base, alreadyHanded: true })).toBe("already_handed_off");
    expect(requestGrantRefusal({ ...base, note: " x " })).toBe("note_required");
    expect(requestGrantRefusal({ ...base, request: { ...base.request, status: "approved" } })).toBe("request_not_pending");
    expect(requestGrantRefusal({ ...base, request: null })).toBe("request_not_found");
    expect(requestGrantRefusal({ ...base, request: { ...base.request, expiresAt: base.now } })).toBe("request_expired");
  });

  it("bounds standing hand-offs to 7 days, 20 deploys and a sane diff limit", () => {
    const s = { switchOn: true, environmentFound: true, mayApprove: true, freshTap: false, note: "Away until Friday", days: 3, maxUses: 5, maxFiles: 30 };
    expect(standingGrantRefusal(s)).toBeNull();
    expect(standingGrantRefusal({ ...s, days: 8 })).toBe("invalid_days");
    expect(standingGrantRefusal({ ...s, days: 1.5 })).toBe("invalid_days");
    expect(standingGrantRefusal({ ...s, maxUses: 21 })).toBe("invalid_uses");
    expect(standingGrantRefusal({ ...s, maxFiles: 0 })).toBe("invalid_limits");
    expect(standingGrantRefusal({ ...s, freshTap: true })).toBe("fresh_tap_required");
    expect(standingGrantRefusal({ ...s, mayApprove: false })).toBe("not_an_approver");
  });
});

describe("separation of duties", () => {
  it("keeps one live decision on rules needing two or more approvals", () => {
    expect(roomForHandoffApproval({ required: 1, approvals: [] })).toBe(true);
    expect(roomForHandoffApproval({ required: 1, approvals: [{ byAgent: true }] })).toBe(false);
    expect(roomForHandoffApproval({ required: 2, approvals: [] })).toBe(true);
    expect(roomForHandoffApproval({ required: 2, approvals: [{ byAgent: true }] })).toBe(false);
    expect(roomForHandoffApproval({ required: 2, approvals: [{}] })).toBe(true);
    expect(roomForHandoffApproval({ required: 3, approvals: [{ byAgent: true }] })).toBe(true);
    expect(roomForHandoffApproval({ required: 3, approvals: [{ byAgent: true }, { byAgent: true }] })).toBe(false);
  });

  it("a standing hand-off never covers the grantor's own requests or other environments", () => {
    const h = { environmentId: "e1", repositoryFullName: "acme/checkout", grantedBy: "u2" };
    expect(standingCovers(h, { environmentId: "e1", repositoryFullName: "github:Acme/Checkout", requestedBy: "u1", kind: "deploy" })).toBe(true);
    expect(standingCovers(h, { environmentId: "e1", repositoryFullName: "github:acme/checkout", requestedBy: "u2", kind: "deploy" })).toBe(false);
    expect(standingCovers(h, { environmentId: "e2", repositoryFullName: "github:acme/checkout", requestedBy: "u1", kind: "deploy" })).toBe(false);
    expect(standingCovers(h, { environmentId: "e1", repositoryFullName: "github:acme/other", requestedBy: "u1", kind: "deploy" })).toBe(false);
    expect(standingCovers(h, { environmentId: "e1", repositoryFullName: "github:acme/checkout", requestedBy: "u1", kind: "bypass" })).toBe(false);
    expect(standingCovers({ ...h, repositoryFullName: null }, { environmentId: "e1", repositoryFullName: "github:acme/other", requestedBy: "u1", kind: "deploy" })).toBe(true);
  });
});

describe("risk", () => {
  it("sees nothing new when the picture is the same or a clean release went out", () => {
    expect(newRiskSince(pic(), pic())).toEqual([]);
    expect(newRiskSince(pic(), pic({ history: [{ id: "h2", outcome: "clean", incidents: [] }, { id: "h1", outcome: "clean", incidents: [] }] }))).toEqual([]);
  });

  it("hands back on a bad release, a new incident, a different live commit, new customers, secrets, a risky migration or a bigger diff", () => {
    expect(newRiskSince(pic(), pic({ history: [{ id: "h2", outcome: "rolled_back", incidents: [] }, { id: "h1", outcome: "clean", incidents: [] }] }))[0]).toMatch(/went badly/);
    expect(newRiskSince(pic(), pic({ history: [{ id: "h1", outcome: "clean", incidents: [{ title: "5xx", reportedAt: "2026-12-08T10:00:00Z" }] }] }))[0]).toMatch(/new incident/);
    expect(newRiskSince(pic(), pic({ apps: [{ id: "a1", name: "checkout", liveCommit: "bbbbbbb2" }] }))[0]).toMatch(/now runs bbbbbbb/);
    expect(newRiskSince(pic(), pic({ customers: [{ key: "region", value: "us" }, { key: "tenant", value: "acme" }] }))[0]).toMatch(/tenant:acme/);
    expect(newRiskSince(pic(), pic({ secrets: [{ name: "DB_URL" }, { name: "STRIPE" }] }))[0]).toMatch(/more secret/);
    expect(newRiskSince(pic(), pic({ code: { state: "read", files: 4, rollback: "needs_plan" } }))[0]).toMatch(/rollback plan/);
    expect(newRiskSince(pic(), pic({ code: { state: "read", files: 9, rollback: "likely_clean" } }))[0]).toMatch(/grew from 4 files to 9 files/);
  });

  it("standing limits: diff size, migrations, an unreadable diff and a bad last release", () => {
    const limits = parseLimits({ maxFiles: 5 });
    expect(overStandingLimits(pic(), limits)).toEqual([]);
    expect(overStandingLimits(pic({ code: { state: "read", files: 6, rollback: null } }), limits)[0]).toMatch(/over your limit of 5/);
    expect(overStandingLimits(pic({ code: { state: "read", files: 1, rollback: "needs_plan" } }), limits)[0]).toMatch(/database/);
    expect(overStandingLimits(pic({ code: { state: "read", files: 1, rollback: "needs_plan" } }), { ...limits, allowMigrations: true })).toEqual([]);
    expect(overStandingLimits(pic({ code: { state: "unavailable", files: 0, rollback: null } }), limits)[0]).toMatch(/couldn't read the diff/);
    expect(overStandingLimits(pic({ history: [{ id: "h9", outcome: "failed", incidents: [] }] }), limits)[0]).toMatch(/last release here failed/);
  });

  it("parseLimits falls back to safe defaults", () => {
    expect(parseLimits(null)).toEqual({ maxFiles: 30, allowMigrations: false });
    expect(parseLimits({ maxFiles: 9999, allowMigrations: "yes" })).toEqual({ maxFiles: 30, allowMigrations: false });
  });
});

describe("words", () => {
  it("records the approver's reason first, then what held", () => {
    const v = evaluateHandoff({ ...allGood, guard: null });
    const note = handoffApprovalNote({ personNote: "Reviewed the diff", conditions: v.conditions });
    expect(note).toMatch(/^Reviewed the diff — approved for them by the V19 Agent once/);
    expect(note).toContain("its checks passed");
    expect(note).toContain("not set up here: guard");
    expect(conditionLines(v.conditions)).toHaveLength(6);
  });

  it("says where a hand-off stands in one line", () => {
    expect(handoffLine({ scope: "request", status: "active", headline: null, uses: 0, maxUses: 1, endedReason: null, lastCheckAt: null })).toMatch(/checks within a few minutes/);
    expect(handoffLine({ scope: "request", status: "used", headline: null, uses: 1, maxUses: 1, endedReason: null, lastCheckAt: "x" })).toBe("The Agent approved it for you.");
    expect(handoffLine({ scope: "standing", status: "active", headline: null, uses: 2, maxUses: 5, endedReason: null, lastCheckAt: "x" })).toMatch(/^2 of 5 deploys/);
    expect(decideEndReason("approver_wrote_change")).toMatch(/worked on this change/);
  });
});

describe("hand-offs and Reach's change reviews", () => {
  const withReviews = (reviews: Array<{ name: string; verdict: string }>, extra: Record<string, unknown> = {}) => pic({ code: { state: "read", files: 3, rollback: "likely_clean", reviews, ...extra } });

  it("hands back when a review gets worse or a new one says look or stop", () => {
    const seen = withReviews([{ name: "dependency", verdict: "look" }]);
    expect(newRiskSince(seen, withReviews([{ name: "dependency", verdict: "look" }]))).toEqual([]);
    expect(newRiskSince(seen, withReviews([{ name: "dependency", verdict: "stop" }]))).toEqual(["The dependency review now says: policy says stop."]);
    expect(newRiskSince(seen, withReviews([{ name: "dependency", verdict: "look" }, { name: "Terraform", verdict: "look" }]))).toEqual(["The Terraform review now says: worth a look."]);
    expect(newRiskSince(seen, withReviews([{ name: "dependency", verdict: "routine" }, { name: "Dockerfile", verdict: "routine" }]))).toEqual([]);
    expect(newRiskSince(seen, withReviews([{ name: "dependency", verdict: "look" }], { reviewsFailed: ["workflow review"] }))).toEqual(["V19 could not run the workflow review this time."]);
  });

  it("compares no reviews against a picture kept before reviews counted", () => {
    expect(newRiskSince(pic(), withReviews([{ name: "Dockerfile", verdict: "stop" }])).some((l) => /review/.test(l))).toBe(false);
  });

  it("keeps a standing hand-off away from a change a review says stop on", () => {
    const limits = { maxFiles: 50, allowMigrations: false };
    expect(overStandingLimits(withReviews([{ name: "Terraform", verdict: "look" }]), limits)).toEqual([]);
    expect(overStandingLimits(withReviews([{ name: "Terraform", verdict: "stop" }]), limits)).toEqual(["The Terraform review says the policy says stop."]);
    expect(overStandingLimits(withReviews([], { reviewsFailed: ["Dockerfile review"] }), limits)[0]).toMatch(/could not run the Dockerfile review/);
  });
});
