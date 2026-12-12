/** Deploy calendar round 5: approving a GitHub environment from the run map needs a booked slot that covers the run. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ envs: vi.fn(), audit: vi.fn(), gate: vi.fn(), lane: vi.fn(), approved: vi.fn(), token: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs } } }));
vi.mock("@/lib/agentGateway/gatewayService", () => ({ decideGatewayRequest: vi.fn() }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token, parseRepositoryFullName: (full: string) => { const [owner, repo] = full.split("/"); return owner && repo ? { owner, repo } : null; } }));
vi.mock("../githubRunReader", () => ({ listWorkspaceGithubRepositories: vi.fn(async () => [{ fullName: "acme/ledger" }]) }));
vi.mock("@/lib/deployLanes/laneStore", () => ({ laneAllowsRunApproval: m.lane, markRunApproved: m.approved }));
vi.mock("@/lib/deployCalendar/calendarStore", () => ({ runSlotGate: m.gate }));
import { decidePipelineGate } from "../gateDecision";

const input = (over: Record<string, unknown> = {}) => ({ organizationId: "org", userId: "u_dana", userEmail: "dana@example.test", repository: "acme/ledger", runId: 77, gate: { kind: "github_environment", environment: "Production" }, decision: "approve", note: "", ...over });
const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  m.envs.mockResolvedValue([{ id: "env_prod", slug: "production", name: "Production" }]);
  m.lane.mockResolvedValue({ ok: true, claimId: null });
  m.token.mockResolvedValue({ ok: true, token: "t" });
  m.gate.mockResolvedValue({ ok: true, slotId: "s1" });
  m.approved.mockResolvedValue(undefined);
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("approving a GitHub environment from the run map under the slot rule", () => {
  it("approves when a slot covers the run, asked with the repository and the approver", async () => {
    expect(await decidePipelineGate(input())).toEqual({ ok: true, state: "approved" });
    expect(m.gate).toHaveBeenCalledWith({ organizationId: "org", environmentId: "env_prod", repositoryFullName: "acme/ledger", personIds: ["u_dana"], what: "This run" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses without telling GitHub when no open slot covers the run, and records it", async () => {
    m.gate.mockResolvedValueOnce({ ok: false, error: "deploy_slot_required", message: "Production takes deploys only in a booked slot, and none that covers this is open now." });
    expect(await decidePipelineGate(input())).toEqual({ ok: false, error: "deploy_slot_required", status: 409, message: "Production takes deploys only in a booked slot, and none that covers this is open now." });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(m.approved).not.toHaveBeenCalled();
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deploy_calendar.run_held", subjectId: "acme/ledger#77", actorUserId: "u_dana" }));
  });

  it("refuses when the calendar or the environments can't be read", async () => {
    m.gate.mockResolvedValueOnce({ ok: false, error: "deploy_slots_unavailable", message: "V19 couldn't read the deploy calendar to check for a booked slot. This run waits until it can." });
    expect(await decidePipelineGate(input())).toMatchObject({ ok: false, error: "deploy_slots_unavailable", status: 503 });
    m.envs.mockRejectedValueOnce(new Error("db"));
    expect(await decidePipelineGate(input())).toMatchObject({ ok: false, error: "deploy_slots_unavailable", status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never holds a rejection, or a GitHub environment that matches no V19 environment", async () => {
    expect(await decidePipelineGate(input({ decision: "reject", note: "Wrong branch" }))).toEqual({ ok: true, state: "rejected" });
    expect(await decidePipelineGate(input({ gate: { kind: "github_environment", environment: "preview-eu" } }))).toEqual({ ok: true, state: "approved" });
    expect(m.gate).not.toHaveBeenCalled();
  });

  it("checks the lane first: a run that isn't next is told to wait its turn", async () => {
    m.lane.mockResolvedValueOnce({ ok: false, message: "This run is number 2 in line; approve it when it is its turn." });
    expect(await decidePipelineGate(input())).toMatchObject({ ok: false, error: "environment_busy" });
    expect(m.gate).not.toHaveBeenCalled();
  });
});
