import { beforeEach, expect, it, vi } from "vitest";
import { configureAuditStore, type AuditRecord, type SecureAuditStore } from "@/lib/audit/secureAudit";

const m = vi.hoisted(() => ({ upsertUser: vi.fn(), providers: vi.fn(), userFind: vi.fn(), membership: vi.fn(), ensureMembership: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {
  user: { upsert: m.upsertUser, findUnique: m.userFind },
  tenantIdentityProvider: { findMany: m.providers },
  orgMembership: { findFirst: m.membership },
} }));
vi.mock("@/lib/auth/ensurePersonalWorkspaceMembership", () => ({ ensurePersonalWorkspaceMembership: m.ensureMembership }));

class Store implements SecureAuditStore { records: AuditRecord[] = []; async append(r: AuditRecord) { this.records.push(r); } async query() { return this.records; } }
let store: Store;
beforeEach(() => {
  vi.clearAllMocks(); store = new Store(); configureAuditStore(store);
  m.upsertUser.mockResolvedValue({ id: "u1", email: "pat@acme.com" });
  m.providers.mockResolvedValue([{ organizationId: "org_a", verifiedDomains: ["acme.com"] }]);
  m.userFind.mockResolvedValue({ id: "u1" }); m.membership.mockResolvedValue(null);
});
const signIn = async (provider: string, email = "pat@acme.com") => {
  const { authOptions } = await import("@/lib/auth");
  return authOptions.callbacks!.signIn!({ user: { email }, account: { provider } } as never);
};

it("refuses GitHub and password sign-in on an enforced domain and records why", async () => {
  expect(await signIn("github")).toBe("https://visionxixlabs.com/auth/signin?error=CompanySignInRequired");
  expect(await signIn("credentials")).toBe("https://visionxixlabs.com/auth/signin?error=CompanySignInRequired");
  expect(m.upsertUser).not.toHaveBeenCalled();
  expect(store.records.filter((r) => r.action === "auth.failed").map((r) => r.errorCode)).toEqual(["sso.required", "sso.required"]);
});

it("lets company sign-in through and exempts owners", async () => {
  expect(await signIn("sso-ticket")).not.toBe("https://visionxixlabs.com/auth/signin?error=CompanySignInRequired");
  expect(m.providers).not.toHaveBeenCalled();
  m.membership.mockResolvedValue({ id: "owner_membership" });
  expect(await signIn("github")).toBe(true);
});

it("leaves sign-in alone when the enforcement lookup fails", async () => {
  m.providers.mockRejectedValue(new Error("column does not exist"));
  expect(await signIn("github")).toBe(true);
});
