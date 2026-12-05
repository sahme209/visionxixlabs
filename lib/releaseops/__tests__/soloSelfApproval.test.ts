import { describe, expect, it } from "vitest";
import { readSoloWorkspaceFacts, soloSelfApprovalDecision, soloSelfApprovalStillValid, type SoloWorkspaceRepo } from "../soloSelfApproval";

const now = new Date("2026-12-05T18:00:00Z");
const fresh = new Date("2026-12-05T10:00:00Z");
const solo = { members: [{ userId: "me", role: "owner" }], membershipChangesInQuietPeriod: 0, removalsInQuietPeriod: 0 };

describe("one-person workspace self-approval", () => {
  it("allows the only member, as owner, with a fresh sign-in and a quiet team", () => {
    expect(soloSelfApprovalDecision(solo, { userId: "me", signedInAt: fresh, now })).toEqual({ ok: true });
  });

  it("refuses when anyone else is in the workspace", () => {
    expect(soloSelfApprovalDecision({ ...solo, members: [...solo.members, { userId: "x", role: "member" }] }, { userId: "me", signedInAt: fresh, now })).toEqual({ ok: false, error: "self_approval_forbidden" });
    expect(soloSelfApprovalDecision(solo, { userId: "someone-else", signedInAt: fresh, now })).toEqual({ ok: false, error: "self_approval_forbidden" });
  });

  it("refuses a non-owner and a team that changed in the last 24 hours", () => {
    expect(soloSelfApprovalDecision({ ...solo, members: [{ userId: "me", role: "admin" }] }, { userId: "me", signedInAt: fresh, now })).toEqual({ ok: false, error: "self_approval_owner_required" });
    expect(soloSelfApprovalDecision({ ...solo, removalsInQuietPeriod: 1 }, { userId: "me", signedInAt: fresh, now })).toEqual({ ok: false, error: "self_approval_team_recently_changed" });
    expect(soloSelfApprovalDecision({ ...solo, membershipChangesInQuietPeriod: 1 }, { userId: "me", signedInAt: fresh, now })).toEqual({ ok: false, error: "self_approval_team_recently_changed" });
  });

  it("needs a sign-in from the last 12 hours", () => {
    expect(soloSelfApprovalDecision(solo, { userId: "me", signedInAt: null, now })).toEqual({ ok: false, error: "self_approval_fresh_sign_in_required" });
    expect(soloSelfApprovalDecision(solo, { userId: "me", signedInAt: new Date("2026-12-05T05:59:00Z"), now })).toEqual({ ok: false, error: "self_approval_fresh_sign_in_required" });
    expect(soloSelfApprovalDecision(solo, { userId: "me", signedInAt: new Date("2026-12-05T19:00:00Z"), now })).toEqual({ ok: false, error: "self_approval_fresh_sign_in_required" });
  });

  it("stops counting an earlier self-approval once a second person joins", () => {
    expect(soloSelfApprovalStillValid(solo.members, "me")).toBe(true);
    expect(soloSelfApprovalStillValid([...solo.members, { userId: "x", role: "member" }], "me")).toBe(false);
  });

  it("reads other people's changes and removals inside the quiet period", async () => {
    const calls: unknown[] = [];
    const repo: SoloWorkspaceRepo = {
      orgMembership: {
        findMany: async (args) => { calls.push(args); return solo.members; },
        count: async (args) => { calls.push(args); return 0; },
      },
      secureAuditRecord: { count: async (args) => { calls.push(args); return 2; } },
    };
    const facts = await readSoloWorkspaceFacts(repo, "o", "me", now);
    expect(facts).toEqual({ members: solo.members, membershipChangesInQuietPeriod: 0, removalsInQuietPeriod: 2 });
    expect(calls[1]).toMatchObject({ where: { organizationId: "o", NOT: { userId: "me" }, updatedAt: { gte: new Date("2026-12-04T18:00:00Z") } } });
  });
});
