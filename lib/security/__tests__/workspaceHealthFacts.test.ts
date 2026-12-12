import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  csh: vi.fn(), pah: vi.fn(), ac: vi.fn(), wh: vi.fn(), lb: vi.fn(), alerts: vi.fn(), keys: vi.fn(),
  members: vi.fn(), users: vi.fn(), roles: vi.fn(), sessions: vi.fn(),
}));
vi.mock("@/lib/identity/companySignInHealthFacts", () => ({ readCompanySignInHealthFacts: m.csh }));
vi.mock("@/lib/identity/companySignInHealth", () => ({ companySignInHealth: () => ({ tone: "wait", headline: "1 company sign-in problem to look at", sub: "", needs: [{ tone: "wait" }] }) }));
vi.mock("@/lib/iam/privilegedAccessHealthFacts", () => ({ readPrivilegedAccessHealthFacts: m.pah }));
vi.mock("@/lib/iam/privilegedAccessHealth", () => ({ privilegedAccessHealth: () => ({ tone: "ok", headline: "Privileged access is in order", sub: "", needs: [] }) }));
vi.mock("@/lib/releaseops/approverCoverageFacts", () => ({ readApproverCoverageFacts: m.ac }));
vi.mock("@/lib/releaseops/approverCoverage", () => ({ approverCoverage: () => ({ tone: "ok", headline: "Every rule can be met", sub: "", needs: [], rows: [], unknown: [] }) }));
vi.mock("@/lib/webhooks/webhookHealthFacts", () => ({ readWebhookHealthFacts: m.wh }));
vi.mock("@/lib/webhooks/webhookHealth", () => ({ webhookHealth: () => ({ tone: "ok", headline: "No webhooks yet", sub: "", needs: [], rows: [] }) }));
vi.mock("@/lib/iam/leftBehindFacts", () => ({ readLeftBehindFacts: m.lb }));
vi.mock("@/lib/iam/leftBehind", () => ({ leftBehind: () => ({ tone: "bad", headline: "2 people who left", sub: "", unknown: [], people: [{ items: [{ tone: "bad" }] }, { items: [{ tone: "wait" }] }] }) }));
vi.mock("@/lib/db", () => ({ prisma: {
  apiKey: { findMany: m.keys }, orgMembership: { findMany: m.members }, user: { findMany: m.users },
  workspaceCustomRole: { findMany: m.roles }, desktopSessionRecord: { findMany: m.sessions },
} }));
vi.mock("@/lib/cockpit/reviewQueue", () => ({ readUncheckedSecurityAlerts: m.alerts }));

import { readWorkspaceHealthInput } from "../workspaceHealthFacts";

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.csh.mockResolvedValue({ providers: [{ protocol: "oidc" }] });
  m.pah.mockResolvedValue({});
  m.ac.mockResolvedValue({});
  m.wh.mockResolvedValue({});
  m.lb.mockResolvedValue({});
  m.alerts.mockResolvedValue({ total: 2, high: 0 });
  // Accepted members: u1 is still one; u2 (a desktop session owner) has left.
  m.members.mockImplementation(async (q: { select: Record<string, boolean> }) => q.select.role
    ? [{ userId: "u1", role: "member", customRoleId: "gone" }]
    : [{ userId: "u1" }]);
  m.users.mockResolvedValue([{ id: "u1", name: "Dana", email: "dana@example.test" }, { id: "u2", name: null, email: "sam@example.test" }]);
  m.roles.mockResolvedValue([]);
  m.sessions.mockResolvedValue([
    { id: "s1", userId: "u1", deviceLabel: "Dana's Mac", platform: "macos", desktopVersion: "0.1.40", issuedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), lastSeenAt: new Date() },
    { id: "s2", userId: "u2", deviceLabel: "Old laptop", platform: "windows", desktopVersion: "0.1.30", issuedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), lastSeenAt: new Date() },
  ]);
  m.keys.mockResolvedValue([{ id: "k1", name: "ci", prefix: "vxlk_live_ab", scopes: ["governance:request", 4], createdAt: new Date(Date.now() - 5 * 86_400_000), expiresAt: new Date(Date.now() + 2 * 86_400_000), revokedAt: null, rotatedAt: null, lastUsedAt: new Date(Date.now() - 3_600_000) }]);
});

describe("readWorkspaceHealthInput", () => {
  it("reads every area through its own kernel and passes the audit trail scene through", async () => {
    const trail = { tone: "ok" as const, headline: "History is sealed", needs: [] };
    const i = await readWorkspaceHealthInput("org1", trail);
    expect(i.sign_in?.tone).toBe("wait");
    expect(i.privileged_access?.headline).toBe("Privileged access is in order");
    expect(i.audit_trail).toBe(trail);
    expect(i.left_behind?.needs).toEqual([{ tone: "bad" }, { tone: "wait" }]);
    expect(i.security_alerts).toEqual({ total: 2, high: 0 });
    expect(i.api_keys).toEqual({ tone: "bad", headline: "ci stops working in 2 days", needs: [{ tone: "bad" }] });
    expect(m.keys).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org1", revokedAt: null } }));
  });

  it("reads custom roles and desktop sessions through their own kernels", async () => {
    const i = await readWorkspaceHealthInput("org1", null);
    expect(i.custom_roles).toMatchObject({ tone: "bad", headline: "1 person is refused because a custom role is gone" });
    expect(i.desktop_sessions).toMatchObject({ tone: "bad", needs: [{ tone: "bad" }] });
    expect(i.desktop_sessions!.headline).toBe("1 desktop session problem to look at");
  });

  it("says plainly when there are no custom roles and no desktop is signed in", async () => {
    m.members.mockImplementation(async (q: { select: Record<string, boolean> }) => q.select.role ? [{ userId: "u1", role: "member", customRoleId: null }] : []);
    m.sessions.mockResolvedValue([]);
    const i = await readWorkspaceHealthInput("org1", null);
    expect(i.custom_roles).toEqual({ tone: "ok", headline: "No custom roles; everyone has their built-in role", needs: [] });
    expect(i.desktop_sessions).toEqual({ tone: "ok", headline: "No desktop is signed in", needs: [] });
  });

  it("makes desktop sessions unknown, never clear, when membership can't be read", async () => {
    m.members.mockImplementation(async (q: { select: Record<string, boolean> }) => { if (q.select.role) return []; throw new Error("db down"); });
    expect((await readWorkspaceHealthInput("org1", null)).desktop_sessions).toBeNull();
  });

  it("makes custom roles unknown when the roles can't be read", async () => {
    m.roles.mockRejectedValue(new Error("db down"));
    expect((await readWorkspaceHealthInput("org1", null)).custom_roles).toBeNull();
  });

  it("makes API keys unknown when the keys can't be read", async () => {
    m.keys.mockRejectedValue(new Error("db down"));
    expect((await readWorkspaceHealthInput("org1", null)).api_keys).toBeNull();
  });

  it("makes one area that fails or can't be read null without stopping the others", async () => {
    m.wh.mockRejectedValue(new Error("db down"));
    m.pah.mockResolvedValue(null);
    m.alerts.mockResolvedValue(undefined);
    const i = await readWorkspaceHealthInput("org1", null);
    expect(i.webhooks).toBeNull();
    expect(i.privileged_access).toBeNull();
    expect(i.security_alerts).toBeNull();
    expect(i.audit_trail).toBeNull();
    expect(i.approvers?.tone).toBe("ok");
  });

  it("says company sign-in is not set up rather than working when there is no provider", async () => {
    m.csh.mockResolvedValue({ providers: [] });
    const i = await readWorkspaceHealthInput("org1", null);
    expect(i.sign_in).toEqual({ tone: "ok", headline: "Not set up; people sign in with their own accounts", needs: [] });
  });
});
