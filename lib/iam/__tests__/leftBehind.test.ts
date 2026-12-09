import { describe, expect, it, vi } from "vitest";
import { leftBehind, tidySentence, type LbFacts } from "@/lib/iam/leftBehind";
import { tidyLeftBehind, tidyNotice, type TidyDb } from "@/lib/iam/leftBehindTidy";

const base = (over: Partial<LbFacts> = {}): LbFacts => ({
  memberUserIds: ["u_ann"], memberEmails: ["ann@acme.test"],
  people: { u_ann: "ann@acme.test", u_bob: "bob@acme.test" },
  schedules: [], overrides: [], policies: [], watch: [], tickets: [], handoffs: [], goals: [], routines: [], slots: [], apiKeys: [],
  ...over,
});

describe("leftBehind", () => {
  it("is quiet when everything names current members", () => {
    const s = leftBehind(base({ schedules: [{ id: "s1", name: "Primary", participantUserIds: ["u_ann"] }], apiKeys: [{ id: "k", name: "CI", createdBy: "ANN@acme.test" }] }));
    expect(s.tone).toBe("ok");
    expect(s.people).toEqual([]);
  });

  it("finds a leaver across every source and ranks on-call first", () => {
    const s = leftBehind(base({
      schedules: [{ id: "s1", name: "Primary", participantUserIds: ["u_ann", "u_bob"] }],
      overrides: [{ scheduleId: "s1", userId: "u_bob", startsAt: "2026-12-10T00:00:00Z", endsAt: "2026-12-11T00:00:00Z" }],
      policies: [{ id: "p1", name: "Critical", userTargets: ["u_bob"] }],
      watch: [{ id: "w", name: "api", rollbackUserId: "u_bob" }],
      tickets: [{ number: 7, title: "DB upgrade", state: "approved", requestedBy: "u_bob" }],
      handoffs: [{ id: "h", grantedBy: "u_bob", scope: "standing", environment: "Production" }],
      goals: [{ id: "g", title: "Fix tests", createdByUserId: "u_bob" }],
      routines: [{ id: "r", name: "Daily digest", createdByUserId: "u_bob" }],
      slots: [{ id: "sl", title: "Release", startsAt: "2026-12-12T09:00:00Z", bookedByUserId: "u_bob", forTicket: false }],
      apiKeys: [{ id: "k", name: "Bob's key", createdBy: "Bob@acme.test" }],
    }));
    expect(s.tone).toBe("bad");
    expect(s.people).toHaveLength(1);
    const bob = s.people[0];
    expect(bob.label).toBe("bob@acme.test");
    expect(bob.items.map((i) => i.kind)).toEqual(["escalation_step", "on_call_rotation", "on_call_cover", "watch_rollback", "approval_handoff", "api_key", "change_ticket", "agent_goal", "agent_routine", "deploy_slot"]);
    expect(bob.tidyCount).toBe(5);
    expect(s.headline).toBe("1 person who left still holds 10 things");
    expect(s.sub).toContain("5 can be tidied in one step");
    expect(s.sub).toContain("5 need someone here");
    expect(tidySentence(bob)).toBe("Take back 1 hand-off, stop 1 Agent goal, switch off 1 routine, cancel 1 deploy slot and revoke 1 API key.");
  });

  it("never offers to cancel a change ticket's own slot", () => {
    const s = leftBehind(base({ slots: [{ id: "sl", title: "V19-3", startsAt: "2026-12-12T09:00:00Z", bookedByUserId: "u_bob", forTicket: true }] }));
    expect(s.people[0].items[0].tidy).toBe(false);
    expect(tidySentence(s.people[0])).toBe("");
  });

  it("names a key maker with no account by email", () => {
    const s = leftBehind(base({ apiKeys: [{ id: "k", name: "Old", createdBy: "gone@ex.test" }, { id: "k2", name: "System", createdBy: "system" }] }));
    expect(s.people.map((p) => p.id)).toEqual(["key:gone@ex.test"]);
    expect(s.people[0].label).toBe("gone@ex.test");
  });

  it("calls an unknown account someone who left", () => {
    const s = leftBehind(base({ goals: [{ id: "g", title: "x", createdByUserId: "u_zed" }] }));
    expect(s.people[0].label).toBe("Someone who left");
    expect(s.tone).toBe("wait");
  });

  it("says what it couldn't read, never all clear", () => {
    const s = leftBehind(base({ schedules: null, apiKeys: null }));
    expect(s.unknown).toEqual(["on_call", "api_keys"]);
    expect(s.tone).toBe("wait");
    expect(s.headline).toContain("not everything could be read");
    expect(s.sub).toContain("Couldn't read on-call, API keys");
  });
});

function db(over: { member?: boolean } = {}) {
  const um = (count: number) => vi.fn(async () => ({ count }));
  return {
    orgMembership: { findFirst: vi.fn(async () => (over.member ? { id: "m" } : null)) },
    user: { findUnique: vi.fn(async () => ({ email: "bob@acme.test" })), findFirst: vi.fn(async () => null) },
    approvalHandoff: { updateMany: um(1) },
    agentGoal: { updateMany: um(2) },
    agentRoutine: { updateMany: um(1) },
    deploySlot: { updateMany: um(1) },
    v19ChangeTicket: { findMany: vi.fn(async () => [{ deploySlotId: "ticketslot" }, { deploySlotId: null }]) },
    apiKey: { updateMany: um(3) },
  };
}
const actor = { userId: "u_ann", label: "ann@acme.test", membershipRole: "admin" };

describe("tidyLeftBehind", () => {
  it("tidies hand-offs, goals, routines, slots and keys for someone who left", async () => {
    const d = db();
    const r = await tidyLeftBehind(d as unknown as TidyDb, { organizationId: "o", actor, person: "u_bob", now: new Date("2026-12-09T12:00:00Z") });
    expect(r).toEqual({ ok: true, who: "bob@acme.test", done: { handoffs: 1, goals: 2, routines: 1, slots: 1, keys: 3 } });
    expect(d.deploySlot.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ bookedByUserId: "u_bob", status: "booked", id: { notIn: ["ticketslot"] } }) }));
    expect(d.apiKey.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ createdBy: { equals: "bob@acme.test", mode: "insensitive" } }) }));
  });

  it("refuses a current member and people who aren't owners or admins", async () => {
    expect(await tidyLeftBehind(db({ member: true }) as unknown as TidyDb, { organizationId: "o", actor, person: "u_bob" })).toEqual({ ok: false, error: "still_a_member" });
    const d = db();
    expect(await tidyLeftBehind(d as unknown as TidyDb, { organizationId: "o", actor: { ...actor, membershipRole: "operator" }, person: "u_bob" })).toEqual({ ok: false, error: "not_allowed" });
    expect(d.approvalHandoff.updateMany).not.toHaveBeenCalled();
  });

  it("only revokes keys for a key maker with no account", async () => {
    const d = db();
    const r = await tidyLeftBehind(d as unknown as TidyDb, { organizationId: "o", actor, person: "key:gone@ex.test" });
    expect(r).toEqual({ ok: true, who: "gone@ex.test", done: { handoffs: 0, goals: 0, routines: 0, slots: 0, keys: 3 } });
    expect(d.agentGoal.updateMany).not.toHaveBeenCalled();
    expect(await tidyLeftBehind(d as unknown as TidyDb, { organizationId: "o", actor, person: "key:nope" })).toEqual({ ok: false, error: "invalid_person" });
  });

  it("says what was done in plain words", () => {
    expect(tidyNotice({ handoffs: 1, goals: 0, routines: 2, slots: 0, keys: 1 })).toBe("1 hand-off taken back, 2 routines switched off, 1 API key revoked.");
    expect(tidyNotice({ handoffs: 0, goals: 0, routines: 0, slots: 0, keys: 0 })).toBe("Nothing was left to tidy.");
  });
});
