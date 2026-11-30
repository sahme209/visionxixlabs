// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn(), env: vi.fn(), update: vi.fn(async () => ({ count: 1 })), audit: vi.fn(async () => true) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/prismaClient", () => ({ Prisma: { DbNull: "DbNull" } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env, updateMany: m.update } } }));
import { PUT } from "../route";

const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/control/environments/change-ticket-rule", { method: "PUT", body: JSON.stringify(body) }));
beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "a1", roles: ["admin"] });
  m.env.mockResolvedValue({ id: "e1", name: "Production", changeTicketRule: null, updatedAt: new Date() });
});

it("admins require a ServiceNow change; only owners remove the rule", async () => {
  expect((await put({ environmentId: "e1", rule: { provider: "servicenow" } })).status).toBe(200);
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: { changeTicketRule: { provider: "servicenow" } } }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ summary: expect.stringContaining("ServiceNow change ticket") }));
  m.env.mockResolvedValue({ id: "e1", name: "Production", changeTicketRule: { provider: "servicenow" }, updatedAt: new Date() });
  expect((await put({ environmentId: "e1", rule: null })).status).toBe(403);
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "o1", roles: ["owner"] });
  expect((await put({ environmentId: "e1", rule: null })).status).toBe(200);
});

it("refuses unknown providers, members and a concurrent change", async () => {
  expect((await put({ environmentId: "e1", rule: { provider: "trello" } })).status).toBe(400);
  m.update.mockResolvedValueOnce({ count: 0 });
  expect((await put({ environmentId: "e1", rule: { provider: "jira", keyPattern: "OPS" } })).status).toBe(409);
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "m1", roles: ["member"] });
  expect((await put({ environmentId: "e1", rule: { provider: "jira" } })).status).toBe(403);
});

it("admins can tighten a rule but not loosen or switch it", async () => {
  m.env.mockResolvedValue({ id: "e1", name: "Production", changeTicketRule: { provider: "servicenow", verify: "servicenow" }, updatedAt: new Date() });
  expect((await put({ environmentId: "e1", rule: { provider: "servicenow" } })).status).toBe(403);
  expect((await put({ environmentId: "e1", rule: { provider: "jira" } })).status).toBe(403);
  m.env.mockResolvedValue({ id: "e1", name: "Production", changeTicketRule: { provider: "servicenow" }, updatedAt: new Date() });
  expect((await put({ environmentId: "e1", rule: { provider: "servicenow", verify: "servicenow" } })).status).toBe(200);
});
