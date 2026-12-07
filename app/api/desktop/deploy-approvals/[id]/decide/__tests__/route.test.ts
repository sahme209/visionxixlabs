import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), decide: vi.fn(), dismiss: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/releaseops/decideDeployApproval", () => ({ decideDeployApproval: m.decide }));
vi.mock("@/lib/releaseops/approvalQueue", () => ({ dismissDeployApproval: m.dismiss }));

import { POST } from "../route";

const call = (body: unknown) => POST(new NextRequest("http://x/api/desktop/deploy-approvals/req_1/decide", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "req_1" }) });

describe("POST /api/desktop/deploy-approvals/{id}/decide", () => {
  beforeEach(() => { vi.clearAllMocks(); m.decide.mockResolvedValue({ ok: true, status: "approved", approvals: 1, requiredApprovals: 1 }); });

  it("lets an admin's desktop session decide through the shared rules", async () => {
    m.session.mockResolvedValue({ id: "s", userId: "u2", organizationId: "o", credentialKind: "desktop_session", role: "admin", capabilities: [] });
    const res = await call({ decision: "approve", note: "ok" });
    expect(res.status).toBe(200);
    expect(m.decide).toHaveBeenCalledWith({ organizationId: "o", userId: "u2", roles: ["admin"], id: "req_1", decision: "approve", note: "ok", signedInAt: null });
  });

  it("leaves role and approver-group rules to the shared decision, and passes the caller's role", async () => {
    m.session.mockResolvedValue({ id: "s", userId: "u3", organizationId: "o", credentialKind: "desktop_session", role: "operator", capabilities: [] });
    m.decide.mockResolvedValueOnce({ ok: false, httpStatus: 403, error: "workspace_admin_required" });
    const res = await call({ decision: "approve" });
    expect(res.status).toBe(403);
    expect(m.decide).toHaveBeenCalledWith(expect.objectContaining({ roles: ["operator"] }));
  });

  it("refuses API keys and malformed decisions without deciding", async () => {
    m.session.mockResolvedValue({ id: "k", userId: "u2", organizationId: "o", credentialKind: "api_key", role: "admin", capabilities: [] });
    expect((await call({ decision: "approve" })).status).toBe(401);
    m.session.mockResolvedValue({ id: "s", userId: "u2", organizationId: "o", credentialKind: "desktop_session", role: "admin", capabilities: [] });
    expect((await call({ decision: "maybe" })).status).toBe(400);
    expect(m.decide).not.toHaveBeenCalled();
  });

  it("passes on the shared refusal, such as deciding your own request", async () => {
    m.session.mockResolvedValue({ id: "s", userId: "u1", organizationId: "o", credentialKind: "desktop_session", role: "owner", capabilities: [] });
    m.decide.mockResolvedValue({ ok: false, httpStatus: 403, error: "self_approval_forbidden" });
    const res = await call({ decision: "approve" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("self_approval_forbidden");
  });

  it("dismisses through the shared rules, never as a decision", async () => {
    m.session.mockResolvedValue({ id: "s", userId: "u2", organizationId: "o", credentialKind: "desktop_session", role: "admin", capabilities: [] });
    m.dismiss.mockResolvedValue({ ok: true, status: "dismissed" });
    const res = await call({ decision: "dismiss", note: "Duplicate" });
    expect(res.status).toBe(200);
    expect(m.dismiss).toHaveBeenCalledWith({ organizationId: "o", userId: "u2", roles: ["admin"], id: "req_1", note: "Duplicate" });
    expect(m.decide).not.toHaveBeenCalled();
  });
});
