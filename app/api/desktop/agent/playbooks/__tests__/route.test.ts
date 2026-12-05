import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  findFirst: vi.fn(),
  deleteMany: vi.fn(),
  updateMany: vi.fn(),
  audit: vi.fn(async () => ({ id: "a" })),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.session }));
vi.mock("@/lib/db", () => ({ prisma: { agentPlaybook: { findMany: mocks.findMany, count: mocks.count, create: mocks.create, findFirst: mocks.findFirst, deleteMany: mocks.deleteMany, updateMany: mocks.updateMany }, auditEvent: { create: mocks.audit } } }));

const steps = [{ action: "open_view", view: "deployment-requests" }, { action: "click", target: "deploy.new" }];
const req = (method: string, body?: unknown) => new NextRequest("https://visionxixlabs.com/api/desktop/agent/playbooks", { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });

describe("Agent playbooks API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ userId: "u1", organizationId: "o1", role: "member" });
    mocks.count.mockResolvedValue(0);
    mocks.create.mockImplementation(async ({ data }: { data: { name: string; description: string; stepsJson: unknown } }) => ({ id: "p1", name: data.name, description: data.description, stepsJson: data.stepsJson }));
  });

  it("saves a recorded playbook and audits it", async () => {
    const { POST } = await import("../route");
    const response = await POST(req("POST", { name: "Start a deploy", description: "", steps }));
    expect(await response.json()).toMatchObject({ ok: true, data: { playbook: { id: "p1", name: "Start a deploy", plan: { steps } } } });
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: "o1", createdByUserId: "u1" }) }));
    expect(mocks.audit).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "agent.playbook_saved" }) });
  });

  it("refuses a playbook that uses a control only a person may use", async () => {
    const { POST } = await import("../route");
    const response = await POST(req("POST", { name: "Approve", steps: [{ action: "click", target: "deploy.approve" }] }));
    expect(response.status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("reports a duplicate name and the workspace limit", async () => {
    const { POST } = await import("../route");
    mocks.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    expect(await (await POST(req("POST", { name: "Start a deploy", steps }))).json()).toMatchObject({ error: "playbook_name_taken" });
    mocks.count.mockResolvedValueOnce(50);
    expect(await (await POST(req("POST", { name: "Another", steps }))).json()).toMatchObject({ error: "playbook_limit_reached" });
  });

  it("lists only playbooks whose steps still pass today's checks", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "p1", name: "Good", description: "", stepsJson: steps },
      { id: "p2", name: "Old", description: "", stepsJson: [{ action: "click", target: "settings.api-keys.create" }] },
    ]);
    const { GET } = await import("../route");
    const body = await (await GET(req("GET"))).json();
    expect(body.data.playbooks.map((playbook: { name: string }) => playbook.name)).toEqual(["Good"]);
  });

  it("lets only the person who taught it, or an owner or admin, remove a playbook", async () => {
    const { DELETE } = await import("../[id]/route");
    const params = { params: Promise.resolve({ id: "p1" }) };
    mocks.findFirst.mockResolvedValue({ id: "p1", name: "Good", createdByUserId: "someone-else" });
    expect((await DELETE(req("DELETE"), params)).status).toBe(403);
    mocks.session.mockResolvedValue({ userId: "u1", organizationId: "o1", role: "admin" });
    mocks.deleteMany.mockResolvedValue({ count: 1 });
    expect((await DELETE(req("DELETE"), params)).status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "agent.playbook_deleted" }) });
  });

  it("lets the person who taught it edit a playbook, and audits the rename", async () => {
    const { PATCH } = await import("../[id]/route");
    const params = { params: Promise.resolve({ id: "p1" }) };
    mocks.findFirst.mockResolvedValue({ id: "p1", name: "Good", createdByUserId: "u1" });
    mocks.updateMany.mockResolvedValue({ count: 1 });
    const edited = [{ action: "type", target: "deploy.title", text: "Release {Version}" }];
    const response = await PATCH(req("PATCH", { name: "Release", description: "Fills the title", steps: edited }), params);
    expect(await response.json()).toMatchObject({ ok: true, data: { playbook: { id: "p1", name: "Release", description: "Fills the title", plan: { steps: edited } } } });
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: "p1", organizationId: "o1" }, data: { name: "Release", description: "Fills the title", stepsJson: edited } });
    expect(mocks.audit).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "agent.playbook_updated", summary: 'Edited the Agent playbook "Good", now "Release" (1 steps)' }) });
  });

  it("refuses edits from others, blocked controls, missing playbooks and duplicate names", async () => {
    const { PATCH } = await import("../[id]/route");
    const params = { params: Promise.resolve({ id: "p1" }) };
    mocks.findFirst.mockResolvedValue({ id: "p1", name: "Good", createdByUserId: "someone-else" });
    expect((await PATCH(req("PATCH", { name: "Good", steps }), params)).status).toBe(403);
    expect((await PATCH(req("PATCH", { name: "Good", steps: [{ action: "click", target: "deploy.approve" }] }), params)).status).toBe(400);
    mocks.findFirst.mockResolvedValue(null);
    expect((await PATCH(req("PATCH", { name: "Good", steps }), params)).status).toBe(404);
    mocks.findFirst.mockResolvedValue({ id: "p1", name: "Good", createdByUserId: "u1" });
    mocks.updateMany.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    expect((await PATCH(req("PATCH", { name: "Taken", steps }), params)).status).toBe(409);
    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
  });
});
