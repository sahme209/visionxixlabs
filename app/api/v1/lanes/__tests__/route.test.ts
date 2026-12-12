// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  actor: vi.fn(async (): Promise<unknown> => ({ ok: true, actor: { organizationId: "o", userId: "u1", capabilities: ["deploy:execute"], via: "api_key", apiKeyId: "key1" } })),
  turn: vi.fn(),
  finish: vi.fn(),
  board: vi.fn(),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/desktop/apiKeyDeployAuthority", () => ({ resolveApiKeyDeployActor: m.actor }));
vi.mock("@/lib/deployLanes/laneStore", () => ({ pipelineLaneTurn: m.turn, finishPipelineRun: m.finish, readDeployLaneBoard: m.board }));
import { GET, POST } from "../route";
import { POST as FINISHED } from "../finished/route";

const req = (path: string, body?: unknown) => new NextRequest(`http://localhost${path}`, body === undefined ? { headers: { authorization: "Bearer k" } } : { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:lanes"] });
});

it("asks for the turn as the key's owner and returns go or wait", async () => {
  m.turn.mockResolvedValueOnce({ ok: true, view: { status: "wait", claimId: "c1", lane: "on", position: 2, ahead: 2, holder: { actor: "Dana" }, alreadyHolding: false, environment: { slug: "production", name: "Production" }, message: "…" } });
  const res = await POST(req("/api/v1/lanes", { environment: "production", runKey: "jenkins-442", repository: "acme/api", ref: "main" }));
  expect(res.status).toBe(200);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "deploy:lanes" }));
  expect(m.turn).toHaveBeenCalledWith({ organizationId: "o", environmentSlug: "production", userId: "u1", runKey: "jenkins-442", repositoryFullName: "acme/api", ref: "main", commitSha: null, isRollback: false });
  expect((await res.json()).data).toMatchObject({ status: "wait", position: 2 });
});

it("refuses bad bodies and owners who can't deploy before touching the lane, and says when lanes can't be read", async () => {
  expect((await POST(req("/api/v1/lanes", { environment: "production", runKey: "r" }))).status).toBe(422);
  m.actor.mockResolvedValueOnce({ ok: false, status: 403, error: "deploy_not_permitted" });
  expect((await POST(req("/api/v1/lanes", { environment: "production", runKey: "r", repository: "a" }))).status).toBe(403);
  expect(m.turn).not.toHaveBeenCalled();
  m.turn.mockResolvedValueOnce({ ok: false, status: 503, error: "deploy_lanes_unavailable" });
  const down = await POST(req("/api/v1/lanes", { environment: "production", runKey: "r", repository: "a" }));
  expect(down.status).toBe(503);
  expect((await down.json()).message).toContain("do not deploy");
});

it("ends the run's hold with its result", async () => {
  m.finish.mockResolvedValueOnce({ ok: true, ended: 1 });
  const res = await FINISHED(req("/api/v1/lanes/finished", { environment: "production", runKey: "jenkins-442", result: "succeeded" }));
  expect(res.status).toBe(200);
  expect(m.finish).toHaveBeenCalledWith({ organizationId: "o", environmentSlug: "production", userId: "u1", runKey: "jenkins-442", result: "succeeded" });
  expect((await res.json()).data).toEqual({ ended: 1 });
});

it("shows who holds an environment and who waits", async () => {
  const entry = { claimId: "c", state: "active", source: "pipeline", actorLabel: "Dana", repositoryFullName: "acme/api", ref: "main", runId: "jenkins-442", provider: null, isRollback: false, position: null, minutes: 4, mine: true };
  m.board.mockResolvedValueOnce({ generatedAt: "2026-12-12T12:00:00.000Z", conflicts: [], environments: [{ environmentId: "e", name: "Production", slug: "production", tier: "production", mode: "one_at_a_time", maxHoldMinutes: 60, needsApproval: false, holder: entry, holders: [entry], queue: [], running: [], overlap: false, sentence: "Dana is deploying acme/api@main (4 min)." }] });
  const res = await GET(req("/api/v1/lanes?environment=production"));
  expect(res.status).toBe(200);
  expect((await res.json()).data).toMatchObject({ lane: "on", scope: "environment", holder: { actor: "Dana", runKey: "jenkins-442", yours: true, minutes: 4 }, waiting: [] });
  m.board.mockResolvedValueOnce({ generatedAt: "x", conflicts: [], environments: [] });
  expect((await GET(req("/api/v1/lanes?environment=staging"))).status).toBe(404);
});
