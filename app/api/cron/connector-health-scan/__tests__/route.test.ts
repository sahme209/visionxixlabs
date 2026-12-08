// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  groups: vi.fn(async () => [] as Array<{ organizationId: string }>),
  dispatch: vi.fn(async () => undefined),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: "s3cret" }) }));
vi.mock("@/lib/db", () => ({ prisma: { pipelineRun: { groupBy: m.groups } } }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.dispatch }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
import { POST } from "../route";

const call = () => POST(new NextRequest("http://localhost/api/cron/connector-health-scan", { method: "POST", headers: { authorization: "Bearer s3cret" } }));
beforeEach(() => { vi.clearAllMocks(); });

it("round 42: never sends sample connector health to a real workspace", async () => {
  m.groups.mockResolvedValueOnce([{ organizationId: "org_real_1" }, { organizationId: "ws_internal_admin" }]);
  const body = await (await call()).json();
  expect(body).toMatchObject({ ok: true, scannedOrgs: 0, skippedNoTelemetry: 2, webhooksFired: 0 });
  expect(m.dispatch).not.toHaveBeenCalled();
  expect(m.audit).not.toHaveBeenCalled();
});

it("round 42: the sandbox workspace still gets the sample health walkthrough", async () => {
  m.groups.mockResolvedValueOnce([{ organizationId: "ws_sandbox_demo" }, { organizationId: "org_real_1" }]);
  const body = await (await call()).json();
  expect(body).toMatchObject({ ok: true, scannedOrgs: 1, skippedNoTelemetry: 1 });
  for (const c of m.dispatch.mock.calls as unknown as Array<[{ organizationId: string }]>) {
    expect(c[0].organizationId).toBe("ws_sandbox_demo");
  }
  expect(m.audit).toHaveBeenCalledTimes(1);
});
