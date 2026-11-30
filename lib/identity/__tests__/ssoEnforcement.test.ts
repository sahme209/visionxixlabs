import { describe, expect, it, vi } from "vitest";
import { companySignInRequired, emailDomain, type SsoEnforcementRepo } from "../ssoEnforcement";

function repo(opts: { providers?: Array<{ organizationId: string; verifiedDomains: string[] }>; userId?: string | null; owner?: boolean }) {
  const findMany = vi.fn(async () => opts.providers ?? []);
  const findFirst = vi.fn(async () => (opts.owner ? { id: "m1" } : null));
  const findUnique = vi.fn(async () => (opts.userId ? { id: opts.userId } : null));
  return { db: { tenantIdentityProvider: { findMany }, orgMembership: { findFirst }, user: { findUnique } } as unknown as SsoEnforcementRepo, findMany, findFirst };
}

describe("company sign-in enforcement", () => {
  it("reads the domain from an email", () => {
    expect(emailDomain("Pat@Acme.COM")).toBe("acme.com");
    expect(emailDomain("nobody")).toBeNull();
    expect(emailDomain("@acme.com")).toBeNull();
  });

  it("requires company sign-in for members on an enforced verified domain", async () => {
    const r = repo({ providers: [{ organizationId: "org_a", verifiedDomains: ["acme.com"] }], userId: "u1" });
    expect(await companySignInRequired(r.db, "pat@acme.com")).toEqual({ organizationIds: ["org_a"] });
    expect(r.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "active", enforceSso: true, revokedAt: null, verifiedDomains: { has: "acme.com" } } }));
  });

  it("requires it for people with no account yet, so a new password account can't be made", async () => {
    const r = repo({ providers: [{ organizationId: "org_a", verifiedDomains: ["acme.com"] }], userId: null });
    expect(await companySignInRequired(r.db, "new@acme.com")).toEqual({ organizationIds: ["org_a"] });
  });

  it("exempts owners of an enforcing workspace", async () => {
    const r = repo({ providers: [{ organizationId: "org_a", verifiedDomains: ["acme.com"] }], userId: "u1", owner: true });
    expect(await companySignInRequired(r.db, "owner@acme.com")).toBeNull();
  });

  it("does nothing when no provider enforces the domain", async () => {
    const r = repo({ providers: [] });
    expect(await companySignInRequired(r.db, "pat@other.com")).toBeNull();
  });
});
