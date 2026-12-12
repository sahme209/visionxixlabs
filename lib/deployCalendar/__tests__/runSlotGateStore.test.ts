/** Deploy calendar round 5: the slot rule for runs V19 doesn't start, and those runs in the record. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ env: vi.fn(), envs: vi.fn(), slots: vi.fn(), executions: vi.fn(), claims: vi.fn(), events: vi.fn(), requests: vi.fn(), policy: vi.fn(), feed: vi.fn(), users: vi.fn(), user: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: db.env, findMany: db.envs }, deploySlot: { findMany: db.slots }, deploymentExecution: { findMany: db.executions },
  deployLaneClaim: { findMany: db.claims }, deployLaneEvent: { findMany: db.events }, agentGatewayRequest: { findMany: db.requests },
  deployCalendarPolicy: { findUnique: db.policy }, deployCalendarFeed: { findFirst: db.feed }, user: { findMany: db.users, findUnique: db.user },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn() }));
import { gatewayTargetRepository, readCalendar, runSlotGate } from "../calendarStore";

const NOW = new Date("2026-12-12T10:00:00Z");
const slotRow = (over: Record<string, unknown> = {}) => ({ id: "s1", environmentId: "env_prod", title: "ledger v9", repositoryFullName: "acme/ledger", ref: null, note: null, startsAt: new Date("2026-12-12T09:50:00Z"), endsAt: new Date("2026-12-12T10:30:00Z"), bookedByLabel: "Dana Park", bookedByUserId: "u_dana", status: "booked", cancelledAt: null, cancelledByLabel: null, createdAt: new Date("2026-12-11T09:00:00Z"), ...over });
const ask = (over: Record<string, unknown> = {}) => runSlotGate({ organizationId: "org", environmentId: "env_prod", repositoryFullName: "acme/ledger", personIds: [], what: "This run", now: NOW, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  db.env.mockResolvedValue({ id: "env_prod", name: "Production", tags: ["slot-gate:on"] });
  db.slots.mockResolvedValue([slotRow()]);
});

describe("runSlotGate", () => {
  it("lets a run through without reading slots when the environment doesn't need one, or isn't in the workspace", async () => {
    db.env.mockResolvedValueOnce({ id: "env_prod", name: "Production", tags: ["guard:strict"] });
    expect(await ask()).toEqual({ ok: true, slotId: null });
    db.env.mockResolvedValueOnce(null);
    expect(await ask()).toEqual({ ok: true, slotId: null });
    expect(db.slots).not.toHaveBeenCalled();
  });

  it("lets it through in an open slot that names its repository, and holds it otherwise", async () => {
    expect(await ask()).toEqual({ ok: true, slotId: "s1" });
    expect(await ask({ repositoryFullName: "acme/web" })).toMatchObject({ ok: false, error: "deploy_slot_required", message: expect.stringContaining("Dana Park has it booked right now for acme/ledger") });
    db.slots.mockResolvedValueOnce([]);
    expect(await ask()).toMatchObject({ ok: false, error: "deploy_slot_required" });
  });

  it("holds the run when the environment or the slots can't be read", async () => {
    db.env.mockRejectedValueOnce(new Error("db"));
    expect(await ask()).toMatchObject({ ok: false, error: "deploy_slots_unavailable", message: "V19 couldn't read the deploy calendar to check for a booked slot. This run waits until it can." });
    db.slots.mockRejectedValueOnce(new Error("db"));
    expect(await ask()).toMatchObject({ ok: false, error: "deploy_slots_unavailable" });
  });
});

describe("gatewayTargetRepository", () => {
  it("reads owner/name from a gateway target and nothing from free text", () => {
    expect(gatewayTargetRepository("acme/web@v2")).toBe("acme/web");
    expect(gatewayTargetRepository("acme/web")).toBe("acme/web");
    expect(gatewayTargetRepository("the billing service")).toBeUndefined();
    expect(gatewayTargetRepository("acme/web/extra@main")).toBeUndefined();
  });
});

describe("planned against what happened reads every way a deploy went out", () => {
  beforeEach(() => {
    db.envs.mockResolvedValue([{ id: "env_prod", name: "Production", tier: "production", changeWindowRuleJson: null, laneMode: "one_at_a_time", tags: [] }]);
    db.slots.mockResolvedValue([]);
    db.policy.mockResolvedValue(null);
    db.feed.mockResolvedValue(null);
    db.users.mockResolvedValue([{ id: "u_dana", name: "Dana Park", email: null }]);
    db.user.mockResolvedValue({ name: "Dana Park", email: null });
    db.executions.mockResolvedValue([{ id: "x1", environmentId: "env_prod", repositoryFullName: "acme/web", completedAt: new Date("2026-12-11T10:20:00Z"), createdAt: new Date("2026-12-11T10:05:00Z"), triggeredByUserId: "u_dana" }]);
    db.claims.mockResolvedValue([
      { id: "c_ok", environmentId: "env_prod", source: "github_run", provider: null, repositoryFullName: "acme/ledger", actorLabel: "@sam", startedAt: new Date("2026-12-11T12:00:00Z"), requestedAt: new Date("2026-12-11T11:58:00Z"), endedAt: new Date("2026-12-11T12:09:00Z") },
      { id: "c_failed", environmentId: "env_prod", source: "github_run", provider: null, repositoryFullName: "acme/ledger", actorLabel: "@sam", startedAt: new Date("2026-12-11T14:00:00Z"), requestedAt: new Date("2026-12-11T14:00:00Z"), endedAt: new Date("2026-12-11T14:09:00Z") },
      { id: "c_octo", environmentId: "env_prod", source: "external_gate", provider: "octopus", repositoryFullName: "Spaces-1 / Release 41", actorLabel: "Octopus Deploy", startedAt: null, requestedAt: new Date("2026-12-11T16:00:00Z"), endedAt: new Date("2026-12-11T16:20:00Z") },
      { id: "c_twin", environmentId: "env_prod", source: "github_run", provider: null, repositoryFullName: "acme/web", actorLabel: "@dana", startedAt: new Date("2026-12-11T10:06:00Z"), requestedAt: new Date("2026-12-11T10:05:00Z"), endedAt: new Date("2026-12-11T10:21:00Z") },
    ]);
    db.events.mockResolvedValue([
      { claimId: "c_ok", detail: "acme/ledger run 77 finished; the lane is free" },
      { claimId: "c_failed", detail: "acme/ledger run 78 ended (failure); the lane is free" },
      { claimId: "c_octo", detail: "Octopus Deploy run Spaces-1 / Release 41 finished in Octopus Deploy; the lane is free" },
      { claimId: "c_twin", detail: "acme/web run 80 finished; the lane is free" },
    ]);
    db.requests.mockResolvedValue([{ id: "g1", environmentId: "env_prod", agentName: "release-bot", target: "acme/billing@v4", decidedAt: new Date("2026-12-11T18:00:00Z"), createdAt: new Date("2026-12-11T17:50:00Z"), outcomeAt: new Date("2026-12-11T18:12:00Z") }]);
  });

  it("adds GitHub, outside-tool and Agent gateway deploys that succeeded, once each", async () => {
    const data = await readCalendar("org", "u_dana", NOW);
    expect(data?.deploys?.map((d) => [d.id, d.via ?? "V19", d.repositoryFullName ?? null, d.by])).toEqual([
      ["x1", "V19", "acme/web", "Dana Park"],
      ["lane:c_ok", "GitHub Actions", "acme/ledger", "@sam"],
      ["lane:c_octo", "Octopus Deploy", null, "Spaces-1 / Release 41"],
      ["gateway:g1", "Agent gateway", "acme/billing", "release-bot"],
    ]);
    expect(db.requests.mock.calls[0][0].where).toMatchObject({ organizationId: "org", actionKind: "deploy", outcome: "succeeded" });
    expect(db.claims.mock.calls[0][0].where).toMatchObject({ organizationId: "org", state: "finished", endReason: "run_completed" });
  });

  it("still shows V19's own runs when the outside records can't be read", async () => {
    db.claims.mockRejectedValueOnce(new Error("db"));
    db.requests.mockRejectedValueOnce(new Error("db"));
    expect((await readCalendar("org", "u_dana", NOW))?.deploys?.map((d) => d.id)).toEqual(["x1"]);
  });
});
