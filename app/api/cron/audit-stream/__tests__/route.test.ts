// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ run: vi.fn(async () => ({ streams: 1, delivered: 5, failed: 0, skipped: 0 })), alerts: vi.fn(async () => ({ found: 1, recorded: 1, workspacesNotified: 1, alertsSent: 1 })), secret: "s" as string | null }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/audit/auditStreamDeliver", () => ({ deliverAuditStreams: m.run }));
vi.mock("@/lib/security/securityAlertServer", () => ({ securityAlerts: { run: m.alerts } }));
import { GET } from "../route";
const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/audit-stream", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s"; m.alerts.mockImplementation(async () => ({ found: 1, recorded: 1, workspacesNotified: 1, alertsSent: 1 })); });

it("requires the cron secret and reports the run", async () => {
  expect((await call()).status).toBe(401);
  expect(m.run).not.toHaveBeenCalled();
  const res = await call("Bearer s");
  expect(await res.json()).toMatchObject({ ok: true, delivered: 5, securityAlerts: { alertsSent: 1 } });
  m.secret = null;
  expect((await call("Bearer s")).status).toBe(503);
});

it("keeps delivering audit streams when security alerts fail, and reports it", async () => {
  m.alerts.mockImplementation(async () => { throw new Error("db down"); });
  const res = await call("Bearer s");
  expect(res.status).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, delivered: 5, securityAlerts: "unavailable" });
  expect(m.run).toHaveBeenCalledTimes(1);
});
