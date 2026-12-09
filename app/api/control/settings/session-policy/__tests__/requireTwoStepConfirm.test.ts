// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  context: vi.fn(), session: vi.fn(), current: vi.fn(), upsert: vi.fn(async () => ({})), deleteMany: vi.fn(async () => ({})),
  preview: vi.fn(), audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.context }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/iam/twoStepCoverageFacts", () => ({ readTwoStepPreview: m.preview }));
vi.mock("@/lib/db", () => ({ prisma: { workspaceSessionPolicy: { findUnique: m.current, upsert: m.upsert, deleteMany: m.deleteMany } } }));
import { PUT } from "../route";

const put = (body: unknown) => new NextRequest("http://localhost/api/control/settings/session-policy", { method: "PUT", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  m.context.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "u", roles: ["owner"] });
  m.session.mockResolvedValue({ passwordOnly: false });
  m.current.mockResolvedValue(null);
  m.preview.mockResolvedValue([]);
});

it("requires two-step at once when nobody signed in with only a password", async () => {
  expect((await PUT(put({ requireMfa: true }))).status).toBe(200);
  expect(m.upsert).toHaveBeenCalled();
});

it("names who it would stop and asks to confirm, then goes ahead", async () => {
  m.preview.mockResolvedValue([{ email: "lee@acme.com", signIns: 3 }]);
  const r = await PUT(put({ requireMfa: true }));
  expect(r.status).toBe(409);
  const body = await r.json();
  expect(body).toMatchObject({ error: "would_stop_password_sign_ins", people: [{ email: "lee@acme.com" }] });
  expect(body.message).toContain("lee@acme.com");
  expect(m.upsert).not.toHaveBeenCalled();
  expect((await PUT(put({ requireMfa: true, confirm: true }))).status).toBe(200);
  expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ detail: expect.objectContaining({ confirmed: true }) }));
});

it("asks to confirm when it can't tell who would be stopped", async () => {
  m.preview.mockResolvedValue(null);
  const r = await PUT(put({ requireMfa: true }));
  expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({ people: null });
});

it("doesn't ask again when it is already required, or for other changes", async () => {
  m.current.mockResolvedValue({ maxSessionHours: null, idleMinutes: null, requireMfa: true });
  expect((await PUT(put({ requireMfa: true }))).status).toBe(200);
  expect((await PUT(put({ idleMinutes: 30 }))).status).toBe(200);
  expect(m.preview).not.toHaveBeenCalled();
});

it("still refuses an owner who signed in with only a password", async () => {
  m.session.mockResolvedValue({ passwordOnly: true });
  expect((await PUT(put({ requireMfa: true, confirm: true }))).status).toBe(409);
  expect(m.upsert).not.toHaveBeenCalled();
});
