// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "admin" })),
  overview: vi.fn(async () => ({ services: [{ id: "s1" }], statusPages: [] })),
  saveService: vi.fn(async () => ({ ok: true, id: "s1" })),
  saveCheck: vi.fn(async (): Promise<unknown> => ({ ok: false, error: "too_many" })),
  runCheckNow: vi.fn(async () => ({ ok: true, result: { ok: true } })),
  mute: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/watch/watchStore", () => ({ watchOverview: m.overview, saveService: m.saveService, saveCheck: m.saveCheck, runCheckNow: m.runCheckNow, deleteCheck: vi.fn(), deleteService: vi.fn(), deleteStatusPage: vi.fn(), saveStatusPage: vi.fn() }));
vi.mock("@/lib/watch/watchProbe", () => ({ probe: vi.fn() }));
vi.mock("@/lib/watch/watchOutageStore", () => ({ muteService: m.mute }));
vi.mock("@/lib/watch/watchPageIncidentStore", () => ({ postIncident: vi.fn(), updateIncident: vi.fn(), readPageIncidents: vi.fn(async () => []) }));
vi.mock("@/lib/watch/watchHeartbeatStore", () => ({ readHeartbeats: vi.fn(async () => []), saveHeartbeat: vi.fn(), rotateHeartbeat: vi.fn(), deleteHeartbeat: vi.fn() }));
import { GET, POST } from "../route";

const req = (body?: unknown) => new NextRequest("https://visionxixlabs.com/api/v1/watch", body === undefined ? { headers: { authorization: "Bearer k" } } : { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["watch:read", "watch:manage"] }); m.owner.mockResolvedValue({ userId: "u1", role: "admin" }); });

it("reads the board with watch:read", async () => {
  const res = await GET(req());
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, data: { services: [{ id: "s1" }], heartbeats: [], pageIncidents: [] } });
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "watch:read" }));
});

it("changes Watch as the key owner, never with deploy rights", async () => {
  const res = await POST(req({ action: "save_service", name: "api", rollbackMode: "notify" }));
  expect(res.status).toBe(200);
  expect(m.saveService).toHaveBeenCalledWith({ organizationId: "o", userId: "u1", canDeploy: false }, null, expect.objectContaining({ name: "api" }));
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "watch:manage" }));
});

it("leaves automatic rollback, alerts and rollbacks to the cockpit", async () => {
  expect((await POST(req({ action: "save_service", rollbackMode: "rollback" }))).status).toBe(400);
  expect(m.saveService).not.toHaveBeenCalled();
  for (const action of ["save_alerts", "roll_back", "test_alert"]) expect(await (await POST(req({ action }))).json()).toMatchObject({ error: "invalid_action" });
});

it("refuses a key whose owner left or may not apply changes", async () => {
  m.owner.mockResolvedValueOnce(null);
  expect((await POST(req({ action: "mute_service", serviceId: "s1", minutes: 60 }))).status).toBe(403);
  m.owner.mockResolvedValueOnce({ userId: "u1", role: "viewer" });
  expect(await (await POST(req({ action: "mute_service", serviceId: "s1", minutes: 60 }))).json()).toMatchObject({ error: "forbidden_role" });
  m.owner.mockResolvedValueOnce(undefined);
  expect((await POST(req({ action: "mute_service" }))).status).toBe(503);
  expect(m.mute).not.toHaveBeenCalled();
});

it("maps store refusals to the same statuses as the cockpit", async () => {
  expect((await POST(req({ action: "save_check", serviceId: "s1" }))).status).toBe(409);
  expect((await POST(req({ action: "run_check", id: "c1" }))).status).toBe(200);
});
