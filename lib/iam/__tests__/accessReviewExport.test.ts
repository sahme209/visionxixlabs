import { describe, expect, it } from "vitest";
import { accessReviewCsv, buildAccessReviewExport, type AccessReviewMember } from "../accessReviewBuilder";

const now = new Date("2026-11-29T00:00:00Z");
const m = (email: string, role: string, grantedDaysAgo: number, activeDaysAgo: number | null): AccessReviewMember => ({
  userId: `u_${email}`, email, name: null, role, customRoleId: null,
  grantedAt: new Date(now.getTime() - grantedDaysAgo * 86_400_000).toISOString(),
  lastActivityAt: activeDaysAgo === null ? null : new Date(now.getTime() - activeDaysAgo * 86_400_000).toISOString(),
});

describe("access review export", () => {
  it("suggests keep, revoke or investigate per member and totals them", () => {
    const e = buildAccessReviewExport([m("a@x.io", "owner", 400, 1), m("b@x.io", "operator", 300, 120), m("c@x.io", "read_only", 200, null), m("d@x.io", "admin", 5, null)], now, 90);
    expect(e.totals).toEqual({ keep: 2, revoke: 1, investigate: 1 });
    expect(e.members.map((r) => [r.email, r.recommendation])).toEqual([["b@x.io", "revoke"], ["c@x.io", "investigate"], ["a@x.io", "keep"], ["d@x.io", "keep"]]);
    expect(e.members[0]).toMatchObject({ role: "operator", lastUsedAgeDays: 120, grantedAgeDays: 300 });
  });
  it("writes CSV that a spreadsheet cannot run as a formula", () => {
    const csv = accessReviewCsv(buildAccessReviewExport([{ ...m("=cmd@x.io", "owner", 10, 1), name: 'Ann, "A"' }], now));
    expect(csv.split("\n")[0]).toBe("email,name,role,custom_role_id,granted_at,last_activity_at,granted_age_days,last_activity_age_days,recommendation,reason");
    expect(csv).toContain("'=cmd@x.io,");
    expect(csv).toContain('"Ann, ""A"""');
  });
});
