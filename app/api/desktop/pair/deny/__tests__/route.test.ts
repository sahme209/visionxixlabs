import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ context: vi.fn(), update: vi.fn(), audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.context }));
vi.mock("@/lib/db", () => ({ prisma: { desktopPairingChallengeRecord: { updateMany: m.update } } }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));

beforeEach(() => { vi.clearAllMocks(); m.context.mockResolvedValue({ isAuthenticated: true, userId: "u1", organizationId: "org", roles: ["owner"] }); m.update.mockResolvedValue({ count: 1 }); });
const post = (origin: string, challenge = "chal_1") => new NextRequest("https://visionxixlabs.com/api/desktop/pair/deny", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ challenge }) });

it("ends a pending request at once and audits the decline", async () => {
  const { POST } = await import("../route");
  const res = await POST(post("https://visionxixlabs.com"));
  expect(res.status).toBe(200);
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "chal_1", status: { in: ["pending", "blocked_session_cap"] }, sessionId: null }), data: expect.objectContaining({ status: "denied" }) }));
  expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "pairing_denied_by_user" }));
});

it("refuses cross-site requests and signed-out callers", async () => {
  const { POST } = await import("../route");
  expect((await POST(post("https://evil.example"))).status).toBe(403);
  m.context.mockResolvedValue({ isAuthenticated: false, roles: [] });
  expect((await POST(post("https://visionxixlabs.com"))).status).toBe(401);
  expect(m.update).not.toHaveBeenCalled();
});
