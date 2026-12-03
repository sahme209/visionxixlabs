import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const findFirst = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { tenantIdentityProvider: { findFirst: (...a: unknown[]) => findFirst(...a) } } }));

const { needsCompanySignIn, sessionNeedsCompanySignIn, workspaceRequiresCompanySignIn } = await import("../companySignInSession");
const { COMPANY_SIGN_IN_PROVIDER } = await import("../ssoEnforcement");

describe("required company sign-in for existing sessions", () => {
  it("only a company sign-in session passes once enforced; owners are exempt", () => {
    expect(needsCompanySignIn({ signInMethod: "credentials", role: "operator", enforcing: true })).toBe(true);
    expect(needsCompanySignIn({ signInMethod: undefined, role: "viewer", enforcing: true })).toBe(true);
    expect(needsCompanySignIn({ signInMethod: COMPANY_SIGN_IN_PROVIDER, role: "operator", enforcing: true })).toBe(false);
    expect(needsCompanySignIn({ signInMethod: "credentials", role: "owner", enforcing: true })).toBe(false);
    expect(needsCompanySignIn({ signInMethod: "credentials", role: "operator", enforcing: false })).toBe(false);
  });

  it("checks the workspace's enforcing connection for the email's domain, and never locks out on a read error", async () => {
    findFirst.mockResolvedValueOnce({ id: "idp_1" });
    expect(await workspaceRequiresCompanySignIn("org_a", "a@Acme.com")).toBe(true);
    expect(findFirst.mock.calls[0][0].where).toMatchObject({ organizationId: "org_a", enforceSso: true, verifiedDomains: { has: "acme.com" } });
    findFirst.mockRejectedValueOnce(new Error("db down"));
    expect(await workspaceRequiresCompanySignIn("org_a", "a@acme.com")).toBe(false);
    expect(await workspaceRequiresCompanySignIn("org_a", "not-an-email")).toBe(false);
  });

  it("combines both for one session", async () => {
    findFirst.mockResolvedValue({ id: "idp_1" });
    expect(await sessionNeedsCompanySignIn({ signInMethod: "credentials" }, { organizationId: "org_a", email: "a@acme.com", role: "operator" })).toBe(true);
    expect(await sessionNeedsCompanySignIn({ signInMethod: COMPANY_SIGN_IN_PROVIDER }, { organizationId: "org_a", email: "a@acme.com", role: "operator" })).toBe(false);
    expect(await sessionNeedsCompanySignIn(null, { organizationId: "org_a", email: "a@acme.com", role: "owner" })).toBe(false);
  });
});
