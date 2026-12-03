import { describe, expect, it } from "vitest";
import { ENFORCEMENT_SIGN_OUT_REASON, signOutDesktopsForEnforcement, type EnforcementSignOutDb } from "../ssoEnforcementSignOut";

function db() {
  const calls: Array<Record<string, unknown>> = [];
  const d: EnforcementSignOutDb = {
    orgMembership: { async findMany() { return [{ userId: "u_member" }, { userId: "u_contractor" }]; } },
    user: { async findMany() { return [{ id: "u_member", email: "Member@Acme.com" }, { id: "u_contractor", email: "c@gmail.com" }]; } },
    desktopSessionRecord: { async updateMany(args) { calls.push(args); return { count: 2 }; } },
  };
  return { d, calls };
}

describe("signing desktop apps out when company sign-in becomes required", () => {
  it("ends only non-owner sessions on the verified domains, with a reason the person sees", async () => {
    const { d, calls } = db();
    const now = new Date("2026-12-03T00:00:00Z");
    expect(await signOutDesktopsForEnforcement(d, { organizationId: "org_a", verifiedDomains: ["acme.com"], now })).toBe(2);
    expect(calls).toEqual([{
      where: { organizationId: "org_a", userId: { in: ["u_member"] }, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now, revokeReason: ENFORCEMENT_SIGN_OUT_REASON },
    }]);
  });

  it("does nothing without verified domains or matching members", async () => {
    const { d, calls } = db();
    const now = new Date();
    expect(await signOutDesktopsForEnforcement(d, { organizationId: "org_a", verifiedDomains: [], now })).toBe(0);
    expect(await signOutDesktopsForEnforcement(d, { organizationId: "org_a", verifiedDomains: ["other.com"], now })).toBe(0);
    expect(calls).toEqual([]);
  });
});
