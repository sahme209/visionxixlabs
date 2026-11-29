import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ context: vi.fn(), admin: vi.fn(), origin: vi.fn(), apply: vi.fn(), audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.context }));
vi.mock("@/lib/auth/platformAdmin", () => ({ isAdminOrOwner: m.admin }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.origin }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/import/applyImport", () => ({ applyImport: m.apply }));

const actor = { isAuthenticated: true, organizationId: "org", userId: "owner", email: "o@example.test", roles: ["owner"] };
beforeEach(() => { vi.clearAllMocks(); m.context.mockResolvedValue(actor); m.admin.mockReturnValue(true); m.origin.mockReturnValue(true); });
const post = (body: unknown) => new NextRequest("https://example.test/api/control/import", { method: "POST", body: JSON.stringify(body) });
const HARNESS = "pipeline:\n  name: P\n  stages:\n    - stage:\n        name: Prod\n        type: Deployment\n        spec:\n          deploymentType: Kubernetes\n          environment: { environmentRef: prod }\n";

it("previews without creating anything", async () => {
  const { POST } = await import("../route");
  const res = await POST(post({ source: "harness", text: HARNESS }));
  expect(res.status).toBe(200);
  expect((await res.json()).data.plan.environments).toEqual([{ slug: "prod", name: "prod", tier: "prod", requiresApproval: false }]);
  expect(m.apply).not.toHaveBeenCalled();
});

it("applies for an owner and audits it", async () => {
  m.apply.mockResolvedValue({ plan: { name: "P" }, created: ["prod"], existing: [], failed: [], graceUntil: "2027-05-29T00:00:00.000Z" });
  const { POST } = await import("../route");
  const res = await POST(post({ source: "harness", text: HARNESS, mode: "apply" }));
  expect(res.status).toBe(200);
  expect(m.apply).toHaveBeenCalledWith({ organizationId: "org", actorId: "owner", source: "harness", text: HARNESS });
  expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "environment.imported" }));
});

it("refuses non-owners, cross-origin requests and bad input", async () => {
  const { POST } = await import("../route");
  m.admin.mockReturnValue(false);
  expect((await POST(post({ source: "harness", text: HARNESS }))).status).toBe(403);
  m.admin.mockReturnValue(true); m.origin.mockReturnValue(false);
  expect((await POST(post({ source: "harness", text: HARNESS, mode: "apply" }))).status).toBe(403);
  m.origin.mockReturnValue(true);
  expect((await POST(post({ source: "jenkins", text: HARNESS }))).status).toBe(400);
  expect((await POST(post({ source: "octopus", text: "nope" }))).status).toBe(422);
  expect(m.apply).not.toHaveBeenCalled();
});
