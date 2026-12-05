// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ ctx: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn(), audit: vi.fn(async () => true), unenrolled: vi.fn(async () => true), sameOrigin: vi.fn(() => true) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.sameOrigin }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ workspaceUnenrolled: m.unenrolled }));
vi.mock("@/lib/db", () => ({ prisma: { agentIdentity: { findMany: m.findMany, count: m.count, create: m.create, findFirst: m.findFirst, deleteMany: m.deleteMany } } }));
import { DELETE, GET, POST } from "../route";

const admin = { isAuthenticated: true, organizationId: "org-1", userId: "u-1", roles: ["admin"] };
const post = (body: unknown) => new NextRequest("https://app.test/api/control/agent-identities", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const del = (id: string) => new NextRequest(`https://app.test/api/control/agent-identities?id=${id}`, { method: "DELETE" });

beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue(admin);
  m.sameOrigin.mockReturnValue(true);
  m.unenrolled.mockResolvedValue(true);
  m.findMany.mockResolvedValue([]);
  m.count.mockResolvedValue(0);
  m.create.mockImplementation(async (a: { data: Record<string, string> }) => ({ id: "ai_1", ...a.data }));
});

describe("agent identities", () => {
  it("shows members the built-in marks and the workspace's own, scoped to the workspace", async () => {
    m.ctx.mockResolvedValue({ ...admin, roles: ["member"] });
    m.findMany.mockResolvedValue([{ id: "ai_1", kind: "login", value: "acme-agent[bot]", vendor: "Acme" }]);
    const body = await (await GET()).json();
    expect(body.data.canManage).toBe(false);
    expect(body.data.builtIn.some((b: { vendor: string }) => b.vendor === "OpenAI Codex")).toBe(true);
    expect(body.data.custom).toHaveLength(1);
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org-1" } }));
  });

  it("lets an admin add one and audits it", async () => {
    const res = await POST(post({ kind: "login", value: "acme-agent[bot]", vendor: "Acme agent" }));
    expect(res.status).toBe(201);
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: "org-1", createdBy: "u-1" }) }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "governance.agent_identity_added" }));
  });

  it("refuses members, cross-origin requests, bad input, built-ins, duplicates and the 201st", async () => {
    m.ctx.mockResolvedValueOnce({ ...admin, roles: ["member"] });
    expect((await (await POST(post({ kind: "login", value: "acme[bot]", vendor: "A" }))).json()).error).toBe("workspace_admin_required");
    m.sameOrigin.mockReturnValueOnce(false);
    expect((await POST(post({}))).status).toBe(403);
    expect((await (await POST(post({ kind: "branch_prefix", value: "feature", vendor: "A" }))).json()).error).toBe("invalid_agent_identity");
    expect((await (await POST(post({ kind: "branch_prefix", value: "CODEX/", vendor: "A" }))).json()).error).toBe("agent_identity_built_in");
    m.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    expect((await (await POST(post({ kind: "login", value: "acme[bot]", vendor: "A" }))).json()).error).toBe("agent_identity_exists");
    m.count.mockResolvedValueOnce(200);
    expect((await (await POST(post({ kind: "login", value: "acme[bot]", vendor: "A" }))).json()).error).toBe("agent_identity_limit");
  });

  it("removes one in the admin's workspace only, and not while Governance is enrolled", async () => {
    m.findFirst.mockResolvedValue({ kind: "login", value: "acme[bot]", vendor: "A" });
    expect((await DELETE(del("ai_1"))).status).toBe(200);
    expect(m.deleteMany).toHaveBeenCalledWith({ where: { id: "ai_1", organizationId: "org-1" } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "governance.agent_identity_removed" }));
    m.unenrolled.mockResolvedValueOnce(false);
    expect((await (await DELETE(del("ai_1"))).json()).error).toBe("governance_configuration_mutation_unavailable");
    m.findFirst.mockResolvedValueOnce(null);
    expect((await DELETE(del("ai_2"))).status).toBe(404);
  });

  it("reports storage trouble as unavailable", async () => {
    m.findMany.mockRejectedValueOnce(new Error("db"));
    expect((await GET()).status).toBe(503);
  });
});
