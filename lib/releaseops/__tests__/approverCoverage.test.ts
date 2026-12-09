import { describe, expect, it } from "vitest";
import { approverCoverage, type AcFacts } from "../approverCoverage";

const now = new Date("2026-12-09T12:00:00Z");
const recent = new Date("2026-12-01T00:00:00Z");
const old = new Date("2026-09-01T00:00:00Z");

function facts(over: Partial<AcFacts> = {}): AcFacts {
  return {
    environments: [{ id: "e1", name: "Production", tier: "prod", required: 1, approverGroupId: null }],
    groups: [],
    members: [
      { userId: "o1", role: "owner", lastActiveAt: recent },
      { userId: "a1", role: "admin", lastActiveAt: recent },
      { userId: "a2", role: "admin", lastActiveAt: recent },
      { userId: "d1", role: "developer", lastActiveAt: recent },
    ],
    labels: { o1: "Olive", a1: "Ada", a2: "Abe", d1: "Dev", gone: "Gina" },
    activityRead: true,
    ...over,
  };
}

describe("approverCoverage", () => {
  it("is quiet when every rule has spare, active approvers", () => {
    const s = approverCoverage(facts(), now);
    expect(s.tone).toBe("ok");
    expect(s.needs).toEqual([]);
    expect(s.rows[0]).toMatchObject({ approvers: 3, active: 3, who: "owners and admins" });
  });

  it("ignores environments without a rule", () => {
    const s = approverCoverage(facts({ environments: [{ id: "e1", name: "Dev", tier: "dev", required: 0, approverGroupId: null }] }), now);
    expect(s.rows).toEqual([]);
    expect(s.headline).toBe("No environment needs approval");
  });

  it("says a deleted group means nobody can approve", () => {
    const s = approverCoverage(facts({ environments: [{ id: "e1", name: "Production", tier: "prod", required: 1, approverGroupId: "gone" }] }), now);
    expect(s.tone).toBe("bad");
    expect(s.needs[0].kind).toBe("group_gone");
  });

  it("flags a rule the group can never meet, counting only accepted members", () => {
    const s = approverCoverage(facts({
      environments: [{ id: "e1", name: "Production", tier: "prod", required: 2, approverGroupId: "g1" }],
      groups: [{ id: "g1", slug: "cab", name: "CAB", memberUserIds: ["d1", "gone"] }],
    }), now);
    expect(s.needs.map((n) => n.kind)).toEqual(["cannot_be_met", "group_has_leavers"]);
    expect(s.needs[0].detail).toContain("only 1 person in CAB");
    expect(s.needs[1].detail).toContain("Gina");
    expect(s.headline).toBe("1 environment can't get a deploy approved");
  });

  it("warns when there is no spare approver", () => {
    const s = approverCoverage(facts({ environments: [{ id: "e1", name: "Production", tier: "prod", required: 3, approverGroupId: null }] }), now);
    expect(s.needs[0].kind).toBe("one_away");
    expect(s.tone).toBe("wait");
  });

  it("warns when too few approvers used V19 lately", () => {
    const s = approverCoverage(facts({
      environments: [{ id: "e1", name: "Production", tier: "prod", required: 2, approverGroupId: null }],
      members: [
        { userId: "o1", role: "owner", lastActiveAt: recent },
        { userId: "a1", role: "admin", lastActiveAt: old },
        { userId: "a2", role: "admin", lastActiveAt: null },
      ],
    }), now);
    expect(s.needs[0].kind).toBe("quiet");
    expect(s.needs[0].detail).toContain("only 1 of the 3");
  });

  it("never judges quiet approvers when last use couldn't be read, and says so", () => {
    const s = approverCoverage(facts({ activityRead: false, members: [
      { userId: "o1", role: "owner", lastActiveAt: null }, { userId: "a1", role: "admin", lastActiveAt: null }, { userId: "a2", role: "admin", lastActiveAt: null },
    ] }), now);
    expect(s.needs).toEqual([]);
    expect(s.tone).toBe("wait");
    expect(s.sub).toContain("Couldn't read when approvers last used V19");
    expect(s.rows[0].active).toBeNull();
  });

  it("lets a one-person workspace approve itself when the rule needs one", () => {
    const s = approverCoverage(facts({ members: [{ userId: "o1", role: "owner", lastActiveAt: recent }] }), now);
    expect(s.tone).toBe("ok");
  });

  it("still flags a one-person workspace whose rule needs two", () => {
    const s = approverCoverage(facts({ environments: [{ id: "e1", name: "Production", tier: "prod", required: 2, approverGroupId: null }], members: [{ userId: "o1", role: "owner", lastActiveAt: recent }] }), now);
    expect(s.needs[0].kind).toBe("cannot_be_met");
  });

  it("orders the worst first", () => {
    const s = approverCoverage(facts({
      environments: [
        { id: "e1", name: "Staging", tier: "staging", required: 3, approverGroupId: null },
        { id: "e2", name: "Production", tier: "prod", required: 1, approverGroupId: "missing" },
      ],
      groups: [{ id: "g1", slug: "cab", name: "CAB", memberUserIds: ["gone"] }],
    }), now);
    expect(s.needs.map((n) => n.kind)).toEqual(["group_gone", "one_away", "group_has_leavers"]);
  });
});
