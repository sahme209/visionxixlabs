// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ resolve: vi.fn(), wrap: vi.fn(), apply: vi.fn(), audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/desktop/configurationMutationRefusal", () => ({ withUnenrolledConfigurationMutation: m.wrap }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/onboarding/productionApprovers.server", () => ({
  USER_ID_RE: /^[A-Za-z0-9_-]{1,64}$/, applyLetApproveProduction: m.apply, auditLetApproveProduction: m.audit,
  letApproveResult: (o: { error?: string; status?: number; groupName?: string; approvers?: number; changed?: boolean }) => "error" in o ? { ok: false, error: o.error, status: o.status } : { ok: true, groupName: o.groupName, approvers: o.approvers, changed: o.changed },
}));
import { POST } from "../route";

const session = { id: "s1", organizationId: "o", userId: "owner", role: "owner", credentialKind: "desktop_session" };
const applied = { written: [], assigned: [], defaultGroupId: "g1", groupName: "Production approvers", approvers: 3, changed: true };
const req = (body: unknown) => new NextRequest("http://localhost/api/desktop/approvers/production", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue(session);
  m.apply.mockResolvedValue(applied);
  m.wrap.mockImplementation(async (_repo: unknown, _id: unknown, _signal: unknown, assertCurrent: () => Promise<void>, mutate: (tx: unknown) => Promise<unknown>) => { await assertCurrent(); return mutate({}); });
});

it("runs inside the Governance configuration wrapper for the signed-in owner and audits the change", async () => {
  const res = await POST(req({ userId: "rev" }));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, data: { groupName: "Production approvers", approvers: 3, changed: true } });
  expect(m.wrap).toHaveBeenCalledWith(expect.anything(), { organizationId: "o", userId: "owner", sessionId: "s1" }, expect.anything(), expect.any(Function), expect.any(Function));
  expect(m.apply).toHaveBeenCalledWith({}, { organizationId: "o", actorUserId: "owner", userId: "rev" });
  expect(m.audit).toHaveBeenCalledWith(applied, { organizationId: "o", actorUserId: "owner", source: "desktop" });
  expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requiredCapability: "policy:manage" }));
});

it("is owners only: an admin is refused before anything is read", async () => {
  m.resolve.mockResolvedValue({ ...session, role: "admin" });
  expect((await POST(req({ userId: "rev" }))).status).toBe(403);
  expect(m.wrap).not.toHaveBeenCalled();
  m.resolve.mockResolvedValue(undefined);
  expect((await POST(req({ userId: "rev" }))).status).toBe(401);
  m.resolve.mockResolvedValue(session);
  expect((await POST(req({ userId: "a b" }))).status).toBe(400);
  expect(m.wrap).not.toHaveBeenCalled();
});

it("refuses when the session changed or Governance pauses changes, and audits nothing", async () => {
  m.resolve.mockResolvedValueOnce(session).mockResolvedValueOnce({ ...session, role: "admin" });
  m.wrap.mockImplementationOnce(async (_r: unknown, _i: unknown, _s: unknown, assertCurrent: () => Promise<void>) => { try { await assertCurrent(); } catch { throw Error("governance_configuration_mutation_unavailable"); } });
  const res = await POST(req({ userId: "rev" }));
  expect(res.status).toBe(409);
  expect((await res.json()).error).toBe("governance_configuration_mutation_unavailable");
  expect(m.audit).not.toHaveBeenCalled();
});

it("passes a refusal from the change through without auditing", async () => {
  m.apply.mockResolvedValue({ error: "group_full", status: 409 });
  const res = await POST(req({ userId: "rev" }));
  expect(res.status).toBe(409);
  expect((await res.json()).error).toBe("group_full");
  expect(m.audit).not.toHaveBeenCalled();
});
