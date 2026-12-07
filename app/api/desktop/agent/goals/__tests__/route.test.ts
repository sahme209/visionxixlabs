import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
  count: vi.fn(),
  update: vi.fn(),
  enabled: vi.fn(),
  audit: vi.fn(async () => ({ id: "a" })),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.session }));
vi.mock("@/lib/axiom/agentRuntime/agentIdentityPolicy", () => ({ readBackgroundGoals: mocks.enabled }));
vi.mock("@/lib/db", () => ({ prisma: { agentGoal: { findMany: mocks.findMany, findFirst: mocks.findFirst, count: mocks.count, update: mocks.update }, auditEvent: { create: mocks.audit } } }));

const row = (over: Record<string, unknown> = {}) => ({
  id: "g1", organizationId: "o1", createdByUserId: "u1", conversationId: "c1", title: "Fix the tests", goal: "Keep going until the tests pass", repositoryFullName: "acme/app",
  status: "waiting_person", plan: [{ text: "Run the tests", status: "completed" }], notes: null, lastSummary: "Which database should I use?", legCount: 3, consecutiveFailures: 0,
  nextRunAt: new Date("2026-12-07T12:00:00Z"), deadlineAt: new Date("2026-12-07T14:00:00Z"), finishedAt: null, createdAt: new Date("2026-12-07T12:00:00Z"), ...over,
});
const patch = (body: unknown) => new NextRequest("https://visionxixlabs.com/api/desktop/agent/goals/g1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: "g1" }) };

describe("Agent goals API for the desktop panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ userId: "u1", organizationId: "o1", role: "member" });
    mocks.enabled.mockResolvedValue(true);
    mocks.count.mockResolvedValue(0);
    mocks.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row(data));
  });

  it("needs a desktop session", async () => {
    mocks.session.mockResolvedValue(null);
    const { GET } = await import("../route");
    expect((await GET(new NextRequest("https://visionxixlabs.com/api/desktop/agent/goals"))).status).toBe(401);
  });

  it("lists only the person's own goals for a member, and says whether goals are on", async () => {
    mocks.findMany.mockResolvedValue([row(), row({ id: "g2", createdByUserId: "u2" })]);
    mocks.enabled.mockResolvedValue(false);
    const { GET } = await import("../route");
    const body = await (await GET(new NextRequest("https://visionxixlabs.com/api/desktop/agent/goals"))).json();
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o1", createdByUserId: "u1" } }));
    expect(body).toMatchObject({ ok: true, data: { enabled: false, goals: [{ id: "g1", mine: true, legs: 3 }, { id: "g2", mine: false }] } });
    expect(JSON.stringify(body)).not.toContain("notes");
  });

  it("stops a goal and audits it, even when goals are switched off", async () => {
    mocks.findFirst.mockResolvedValue(row({ status: "active" }));
    mocks.enabled.mockResolvedValue(false);
    const { PATCH } = await import("../[id]/route");
    const response = await PATCH(patch({ action: "stop" }), params);
    expect(await response.json()).toMatchObject({ ok: true, data: { goal: { status: "stopped" } } });
    expect(mocks.audit).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "agent.goal_stopped" }) });
  });

  it("sets a waiting goal going again with the person's answer", async () => {
    mocks.findFirst.mockResolvedValue(row());
    const { PATCH } = await import("../[id]/route");
    const response = await PATCH(patch({ action: "resume", note: "Use Postgres" }), params);
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "active", notes: expect.stringContaining("Use Postgres") }) }));
  });

  it("refuses to resume while an admin has goals switched off, or for someone else's goal", async () => {
    const { PATCH } = await import("../[id]/route");
    mocks.enabled.mockResolvedValue(false);
    const off = await PATCH(patch({ action: "resume" }), params);
    expect(off.status).toBe(403);
    expect(await off.json()).toMatchObject({ error: "goals_switched_off" });
    expect(mocks.findFirst).not.toHaveBeenCalled();

    mocks.enabled.mockResolvedValue(true);
    mocks.findFirst.mockResolvedValue(row({ createdByUserId: "u2" }));
    mocks.session.mockResolvedValue({ userId: "u1", organizationId: "o1", role: "owner" });
    const other = await PATCH(patch({ action: "resume" }), params);
    expect(other.status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses an unknown action", async () => {
    const { PATCH } = await import("../[id]/route");
    expect((await PATCH(patch({ action: "delete" }), params)).status).toBe(400);
  });
});
