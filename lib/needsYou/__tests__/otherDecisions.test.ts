import { describe, expect, it } from "vitest";
import { accessToDecide, allDecisions, batchToDecide, decisionCount, mayApproveFor, pauseRunId, pausesToDecide, ticketsToDecide, type Decider } from "../otherDecisions";

const NOW = new Date("2030-01-02T12:00:00Z");
const name = (id: string) => ({ u1: "Sam", u2: "Dana", u3: "Lee" } as Record<string, string>)[id] ?? "A member";
const admin: Decider = { userId: "u1", isAdmin: true, approverGroups: new Map() };
const member: Decider = { userId: "u1", isAdmin: false, approverGroups: new Map() };

const access = (over: Record<string, unknown> = {}) => ({ id: "pa1", userId: "u2", role: "admin", reason: "Fix the billing job", durationMinutes: 60, breakGlass: false, status: "pending", requestedAt: new Date("2030-01-02T10:00:00Z"), ...over });
const ticket = (over: Record<string, unknown> = {}) => ({ id: "t1", number: 7, title: "Rotate the API keys", environmentId: "prod", environmentName: "Production", risk: "high", changeType: "normal", state: "awaiting_approval", requestedBy: "u2", approvals: [], requiredApprovals: 2, windowStart: new Date("2030-01-02T13:00:00Z"), windowEnd: new Date("2030-01-02T14:00:00Z"), createdAt: new Date("2030-01-02T09:00:00Z"), ...over });
const batch = (over: Record<string, unknown> = {}) => ({ id: "b1", flowName: "nightly-ledger", environmentId: "prod", reason: "Add the refunds task", status: "pending", requestedByUserId: "u2", createdAt: new Date("2030-01-02T11:00:00Z"), ...over });

describe("who may decide", () => {
  it("uses the environment's approver group when it names one, else owners and admins", () => {
    const grouped: Decider = { userId: "u1", isAdmin: true, approverGroups: new Map([["prod", ["u3"]]]) };
    expect(mayApproveFor(grouped, "prod")).toBe(false);
    expect(mayApproveFor(grouped, "staging")).toBe(true);
    expect(mayApproveFor({ ...member, approverGroups: new Map([["prod", ["u1"]]]) }, "prod")).toBe(true);
    expect(mayApproveFor(member, null)).toBe(false);
  });
});

describe("privileged access", () => {
  it("lists other people's pending requests for owners and admins only", () => {
    const items = accessToDecide([access(), access({ id: "pa2", userId: "u1" }), access({ id: "pa3", status: "active" })], admin, name);
    expect(items.map((i) => i.id)).toEqual(["access:pa1"]);
    expect(items[0].title).toBe("Dana asks for admin access for 1 h");
    expect(accessToDecide([access()], member, name)).toEqual([]);
  });
  it("says break-glass instead of the reason", () => {
    expect(accessToDecide([access({ breakGlass: true, durationMinutes: 90 })], admin, name)[0]).toMatchObject({ detail: "break-glass", title: "Dana asks for admin access for 1 h 30 min" });
  });
});

describe("change tickets", () => {
  it("skips your own, ones you approved, closed windows and environments you can't approve", () => {
    const rows = [
      ticket(),
      ticket({ id: "t2", requestedBy: "u1" }),
      ticket({ id: "t3", approvals: [{ userId: "u1", at: "2030-01-02T10:00:00Z" }] }),
      ticket({ id: "t4", windowEnd: new Date("2030-01-02T11:00:00Z") }),
      ticket({ id: "t5", state: "approved" }),
    ];
    const items = ticketsToDecide(rows, admin, name, NOW);
    expect(items.map((i) => i.id)).toEqual(["change_ticket:t1"]);
    expect(items[0]).toMatchObject({ title: "Approve change V19-7: Rotate the API keys", by: "Dana", detail: "high risk · Production" });
    expect(items[0].facts).toContainEqual({ label: "Approvals", value: "0 of 2" });
    expect(ticketsToDecide([ticket()], { ...admin, approverGroups: new Map([["prod", ["u3"]]]) }, name, NOW)).toEqual([]);
  });
});

describe("batch flow changes", () => {
  it("lists someone else's pending change when you may approve for its environment", () => {
    expect(batchToDecide([batch(), batch({ id: "b2", requestedByUserId: "u1" }), batch({ id: "b3", status: "approved" })], admin, name).map((i) => i.id)).toEqual(["batch:b1"]);
    expect(batchToDecide([batch()], member, name)).toEqual([]);
    expect(batchToDecide([batch({ environmentId: null })], { ...member, approverGroups: new Map([["prod", ["u1"]]]) }, name)).toEqual([]);
  });
});

describe("together", () => {
  it("orders by longest wait and never counts an unread list as zero", () => {
    const d = { access: accessToDecide([access()], admin, name), changeTickets: ticketsToDecide([ticket()], admin, name, NOW), batch: undefined };
    expect(allDecisions(d).map((i) => i.id)).toEqual(["change_ticket:t1", "access:pa1"]);
    expect(decisionCount(d)).toBe(2);
    expect(decisionCount({})).toBeUndefined();
    expect(decisionCount({ batch: [] })).toBe(0);
  });
});

describe("paused releases", () => {
  const pause = (over: Record<string, unknown> = {}) => ({ runId: "run1", release: "2030.01.02", process: "web-deploy", environmentName: "Production", pause: "Check the canary", since: new Date("2030-01-02T11:00:00Z"), startedByUserId: "u2", allowDeployer: false, responsibleGroupId: null as string | null, ...over });

  it("lists a pause for owners and admins, never for the person who started the run", () => {
    const items = pausesToDecide([pause(), pause({ runId: "run2", startedByUserId: "u1" })], admin, name);
    expect(items.map((i) => i.id)).toEqual(["release_pause:run1"]);
    expect(items[0]).toMatchObject({ queue: "release_pause", title: "Release 2030.01.02 is paused at “Check the canary” in Production", by: "Dana", detail: "web-deploy · continue or stop" });
    expect(pauseRunId(items[0])).toBe("run1");
    expect(pausesToDecide([pause()], member, name)).toEqual([]);
  });

  it("lets the person who started it answer only when the step allows it", () => {
    expect(pausesToDecide([pause({ startedByUserId: "u1", allowDeployer: true })], admin, name)).toHaveLength(1);
  });

  it("asks only the step's responsible group when it names one", () => {
    const row = pause({ responsibleGroupId: "g1" });
    expect(pausesToDecide([row], { ...admin, groupMembers: new Map([["g1", ["u3"]]]) }, name)).toEqual([]);
    expect(pausesToDecide([row], { ...member, groupMembers: new Map([["g1", ["u1"]]]) }, name)).toHaveLength(1);
    expect(pausesToDecide([row], admin, name)).toEqual([]);
  });

  it("counts with the other decisions, and an unread list is never zero", () => {
    const items = pausesToDecide([pause()], admin, name);
    expect(decisionCount({ releasePauses: items })).toBe(1);
    expect(allDecisions({ releasePauses: items, access: [] })).toHaveLength(1);
    expect(decisionCount({})).toBeUndefined();
    expect(pauseRunId({ id: "access:pa1", queue: "access" })).toBeNull();
  });
});
