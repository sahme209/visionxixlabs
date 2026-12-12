import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ auth: vi.fn(), process: vi.fn(), maintenance: vi.fn() }));
vi.mock("@/lib/admin/auth", () => ({ requireAdmin: m.auth }));
vi.mock("@/lib/supportAgent/jobs.server", () => ({ processContactJobs: m.process }));
vi.mock("@/lib/status/maintenance.server", () => ({ runMaintenance: m.maintenance }));
import { GET, POST } from "../route";
const marker = "SYNTHETIC_PRIVATE_WORKER_DIAGNOSTIC";
const request = (authorization?: string) => new NextRequest("http://localhost/synthetic", { method: "POST", headers: authorization ? { authorization } : {} });
beforeEach(() => { vi.resetAllMocks(); m.auth.mockResolvedValue({ user: { id: "synthetic-admin" } }); m.process.mockResolvedValue([{ id: "j1", status: "completed" }]); m.maintenance.mockResolvedValue({ started: 0, completed: 1, reminders: 0 }); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("runs the support jobs for an admin", async () => {
  const response = await POST(request());
  expect(await response.json()).toEqual({ processed: 1, results: [{ id: "j1", status: "completed" }], maintenance: { started: 0, completed: 1, reminders: 0 } });
});
it("still answers when the maintenance run fails", async () => {
  m.maintenance.mockRejectedValue(new Error(marker));
  const response = await POST(request());
  expect(response.status).toBe(200);
  const body = JSON.stringify(await response.json());
  expect(body).not.toContain(marker);
  expect(body).toContain('"maintenance":null');
});
it("accepts the cron secret on GET without an admin session", async () => {
  vi.stubEnv("CRON_SECRET", "synthetic-cron");
  const response = await GET(request("Bearer synthetic-cron"));
  expect(response.status).toBe(200);
  expect(m.auth).not.toHaveBeenCalled();
});
it("refuses without cron secret or admin before any work", async () => {
  m.auth.mockResolvedValue({ error: "denied" });
  const response = await POST(request("Bearer wrong"));
  expect(response.status).toBe(401);
  expect(m.process).not.toHaveBeenCalled();
});
it("keeps worker failure details out of the response", async () => {
  m.process.mockRejectedValue(new Error(marker));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await POST(request());
  expect(response.status).toBe(500);
  expect(JSON.stringify(await response.json())).not.toContain(marker);
});
it("round 43: maintenance still runs when the support jobs fail", async () => {
  m.process.mockRejectedValue(new Error(marker));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await POST(request());
  expect(response.status).toBe(500);
  expect(m.maintenance).toHaveBeenCalledTimes(1);
  expect(await response.json()).toMatchObject({ maintenance: { completed: 1 } });
});
