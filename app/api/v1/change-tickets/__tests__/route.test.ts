// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ auth: vi.fn(), create: vi.fn(async () => ({ id: "rec1", createdAt: new Date("2026-12-01T10:00:00Z") })), audit: vi.fn(async () => true) }));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { changeTicketRecord: { create: m.create } } }));
import { POST } from "../route";

const post = (body: unknown) => POST(new NextRequest("http://localhost/api/v1/change-tickets", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1" }); });

it("records a ServiceNow approval with its scope and window", async () => {
  const res = await post({ provider: "servicenow", ticketKey: "CHG0012345", state: "approved", environment: "production", commit: "A".repeat(40), windowStart: "2026-12-01T22:00:00Z", windowEnd: "2026-12-02T02:00:00Z", approvedBy: "CAB" });
  expect(res.status).toBe(201);
  expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: "o", provider: "servicenow", ticketKey: "CHG0012345", state: "approved", environmentSlug: "production", commitSha: "a".repeat(40), recordedByApiKeyId: "key1" }) }));
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "change:record" }));
});

it("refuses malformed keys, unknown states, reversed windows and extra fields", async () => {
  expect((await post({ provider: "jira", ticketKey: "not a key", state: "approved" })).status).toBe(422);
  expect((await post({ provider: "jira", ticketKey: "OPS-12", state: "maybe" })).status).toBe(422);
  expect((await post({ provider: "jira", ticketKey: "OPS-12", state: "approved", windowStart: "2026-12-02T00:00:00Z", windowEnd: "2026-12-01T00:00:00Z" })).status).toBe(422);
  expect((await post({ provider: "jira", ticketKey: "OPS-12", state: "approved", deployNow: true })).status).toBe(422);
  expect(m.create).not.toHaveBeenCalled();
});

it("needs a change:record key", async () => {
  m.auth.mockResolvedValue({ ok: false, reason: "insufficient_scope", httpStatus: 403, requiredScope: "change:record" });
  expect((await post({ provider: "jira", ticketKey: "OPS-12", state: "approved" })).status).toBe(403);
});
