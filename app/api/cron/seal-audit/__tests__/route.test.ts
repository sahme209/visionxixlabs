// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ secret: "s3cret" as string | undefined, groups: vi.fn(async () => [{ organizationId: "a" }, { organizationId: "b" }]), seal: vi.fn(), records: vi.fn(async () => [{ organizationId: "b" }]) }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/db", () => ({ prisma: { auditEvent: { groupBy: m.groups }, secureAuditRecord: { groupBy: m.records } } }));
vi.mock("@/lib/audit/sealService", () => ({ sealOrganizationAudit: m.seal }));
import { GET } from "../route";

const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/seal-audit", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s3cret"; m.seal.mockResolvedValueOnce({ ok: true, sealed: { sequence: 3 } }).mockResolvedValueOnce({ ok: true, sealed: null }); });

it("seals every workspace with recent events", async () => {
  const body = await (await call("Bearer s3cret")).json();
  expect(body).toMatchObject({ ok: true, workspaces: 2, sealed: 1, unchanged: 1, failed: 0 });
  expect(m.seal).toHaveBeenCalledWith("a");
});
it("needs the cron secret", async () => {
  expect((await call("Bearer nope")).status).toBe(401);
  m.secret = undefined;
  expect((await call("Bearer s3cret")).status).toBe(503);
});
it("round 18: also seals workspaces that only have workforce records", async () => {
  m.records.mockResolvedValueOnce([{ organizationId: "c" }]);
  m.seal.mockReset(); m.seal.mockResolvedValue({ ok: true, sealed: null });
  const body = await (await call("Bearer s3cret")).json();
  expect(body).toMatchObject({ workspaces: 3, unchanged: 3 });
  expect(m.seal).toHaveBeenCalledWith("c");
});
