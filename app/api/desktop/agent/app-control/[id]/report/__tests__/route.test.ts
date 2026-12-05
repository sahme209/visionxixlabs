import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  resolveRequestDesktopSession: vi.fn(),
  updateMany: vi.fn(),
  findFirst: vi.fn(async () => ({ conversationId: "conv_1" })),
  createAudit: vi.fn(async () => ({ id: "a" })),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.resolveRequestDesktopSession }));
vi.mock("@/lib/db", () => ({ prisma: { agentActionProposal: { updateMany: mocks.updateMany, findFirst: mocks.findFirst }, auditEvent: { create: mocks.createAudit } } }));

const post = (body: unknown) => new NextRequest("https://visionxixlabs.com/api/desktop/agent/app-control/run_1/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: "run_1" }) };

describe("POST /api/desktop/agent/app-control/[id]/report", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveRequestDesktopSession.mockResolvedValue({ userId: "user-1", organizationId: "org-1" });
    mocks.updateMany.mockResolvedValue({ count: 1 });
  });

  it("needs a desktop session", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(null);
    const { POST } = await import("../route");
    expect((await POST(post({ outcome: "completed", done: 1, total: 1 }), params)).status).toBe(401);
  });

  it("records the outcome once, only for the person's own open run, and audits it", async () => {
    const { POST } = await import("../route");
    const response = await POST(post({ outcome: "stopped", done: 1, total: 3, detail: "Stopped by the person" }), params);
    expect(await response.json()).toEqual({ ok: true, data: { id: "run_1", status: "failed" } });
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "run_1", organizationId: "org-1", proposedByUserId: "user-1", toolName: "operate_desktop_app", status: "awaiting_app" } }));
    expect(mocks.createAudit).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "agent.app_control_stopped", subjectId: "conv_1" }) });
  });

  it("refuses a bad report and a run that is not open", async () => {
    const { POST } = await import("../route");
    expect((await POST(post({ outcome: "completed", done: 5, total: 1 }), params)).status).toBe(400);
    mocks.updateMany.mockResolvedValue({ count: 0 });
    expect((await POST(post({ outcome: "completed", done: 1, total: 1 }), params)).status).toBe(404);
    expect(mocks.createAudit).not.toHaveBeenCalled();
  });
});
