import { describe, expect, it } from "vitest";
import { buildAccessMap, type AccessMapInput } from "../accessMap";
import { capabilityForSignal, foldLastUse, memberUse, useLine, USE_EVENT_KINDS, USE_RECORD_ACTIONS, type UnusedAccessInput } from "../unusedAccess";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const capabilities = [
  { id: "workspace:read", label: "See the workspace" },
  { id: "github:write", label: "Propose code changes" },
  { id: "deploy:execute", label: "Deploy" },
  { id: "deploy:production_bypass", label: "Emergency production bypass" },
  { id: "members:manage", label: "Manage members" },
];
const roleCapabilities = {
  owner: ["workspace:read", "github:write", "deploy:execute", "deploy:production_bypass", "members:manage"],
  admin: ["workspace:read", "github:write", "deploy:execute", "deploy:production_bypass", "members:manage"],
  operator: ["workspace:read", "github:write", "deploy:execute"],
  read_only: ["workspace:read"],
};
const roleLabels = { owner: "Owner", admin: "Admin", operator: "Operator", read_only: "Read only" };
const assignableRoles = ["admin", "operator", "read_only"];

const input = (over: Partial<UnusedAccessInput> = {}): UnusedAccessInput => ({
  member: { id: "m1", role: "admin", customRole: null, joinedAt: daysAgo(200) },
  capabilities, roleCapabilities, roleLabels, assignableRoles,
  lastUsed: { m1: { "deploy:execute": daysAgo(3), "github:write": daysAgo(10) } },
  now: NOW, ...over,
});

describe("use signals", () => {
  it("maps each recorded kind to exactly one capability and never a read", () => {
    expect(capabilityForSignal("event", "release.production_bypass_used")).toBe("deploy:production_bypass");
    expect(capabilityForSignal("record", "members.invite")).toBe("members:manage");
    expect(capabilityForSignal("event", "members.invite")).toBeNull();
    for (const k of USE_EVENT_KINDS) expect(capabilityForSignal("event", k)).not.toMatch(/:read$/);
    for (const k of USE_RECORD_ACTIONS) expect(capabilityForSignal("record", k)).not.toMatch(/:read$/);
  });

  it("folds grouped rows into the latest use per member and capability", () => {
    const out = foldLastUse(
      [{ userId: "u1", kind: "release.deploy_triggered", at: daysAgo(9) }, { userId: "u1", kind: "release.rollback_triggered", at: new Date(daysAgo(2)) }, { userId: "stranger", kind: "release.deploy_triggered", at: daysAgo(1) }, { userId: null, kind: "member.removed", at: daysAgo(1) }],
      [{ userId: "u1", kind: "members.invite", at: daysAgo(30) }, { userId: "u1", kind: "unknown.action", at: daysAgo(1) }],
      new Map([["u1", "m1"]]),
    );
    expect(out).toEqual({ m1: { "deploy:execute": daysAgo(2), "members:manage": daysAgo(30) } });
  });
});

describe("memberUse", () => {
  it("calls unused only the changing powers with no recorded use, and suggests the narrowest role that keeps the rest", () => {
    const r = memberUse(input());
    expect(r.unused).toEqual(["deploy:production_bypass", "members:manage"]);
    expect(r.held.find((h) => h.capabilityId === "workspace:read")).toMatchObject({ tracked: false, unused: false });
    expect(r.suggestion).toEqual({
      role: "operator", label: "Operator", removes: ["deploy:production_bypass", "members:manage"],
      sentence: "No recorded use in 90 days of emergency production bypass or manage members. Operator keeps everything they did: propose code changes and deploy.",
    });
  });

  it("goes to the narrowest role when nothing changing was used", () => {
    const r = memberUse(input({ lastUsed: {} }));
    expect(r.suggestion?.role).toBe("read_only");
    expect(r.suggestion?.sentence).toMatch(/Read only keeps their read access\.$/);
  });

  it("names powers first and counts the rest when more than three would go", () => {
    const caps = [...capabilities, { id: "policy:manage", label: "Change policy and environments" }, { id: "agent:approve", label: "Approve Agent actions" }];
    const all = caps.map((c) => c.id);
    const r = memberUse(input({ capabilities: caps, roleCapabilities: { ...roleCapabilities, admin: all }, lastUsed: { m1: { "deploy:execute": daysAgo(1), "github:write": daysAgo(1) } } }));
    expect(r.suggestion?.removes).toHaveLength(4);
    expect(r.suggestion?.sentence).toBe("No recorded use in 90 days of emergency production bypass, manage members or 2 other powers. Operator keeps everything they did: propose code changes and deploy.");
  });

  it("keeps the role when every power was used", () => {
    const r = memberUse(input({ lastUsed: { m1: { "deploy:execute": daysAgo(1), "github:write": daysAgo(1), "deploy:production_bypass": daysAgo(40), "members:manage": daysAgo(89) } } }));
    expect(r.unused).toEqual([]);
    expect(r.suggestion).toBeNull();
  });

  it("counts a use older than 90 days as unused", () => {
    const r = memberUse(input({ lastUsed: { m1: { "deploy:execute": daysAgo(3), "github:write": daysAgo(3), "members:manage": daysAgo(91) } } }));
    expect(r.unused).toContain("members:manage");
  });

  it("judges nobody when the audit log couldn't be read", () => {
    const r = memberUse(input({ lastUsed: null }));
    expect(r.known).toBe(false);
    expect(r.unused).toEqual([]);
    expect(r.suggestion).toBeNull();
    expect(useLine(r, "members:manage", NOW)).toBe("Their recent use couldn't be read just now.");
  });

  it("judges nobody who joined less than 90 days ago", () => {
    const r = memberUse(input({ member: { id: "m1", role: "admin", customRole: null, joinedAt: daysAgo(20) }, lastUsed: {} }));
    expect(r.unused).toEqual([]);
    expect(r.suggestion).toBeNull();
    expect(useLine(r, "members:manage", NOW)).toBe("No recorded use yet; they joined less than 90 days ago.");
  });

  it("never suggests a narrower role for an owner", () => {
    const r = memberUse(input({ member: { id: "m1", role: "owner", customRole: null, joinedAt: daysAgo(200) }, lastUsed: {} }));
    expect(r.unused.length).toBeGreaterThan(0);
    expect(r.suggestion).toBeNull();
  });

  it("keeps the custom role applied when choosing a narrower role", () => {
    // Custom role already removes deploy; Operator then holds only read + code changes, which still covers what they used.
    const r = memberUse(input({ member: { id: "m1", role: "admin", customRole: { name: "No deploys", removed: ["deploy:execute"] }, joinedAt: daysAgo(200) }, lastUsed: { m1: { "github:write": daysAgo(5) } } }));
    expect(r.held.map((h) => h.capabilityId)).not.toContain("deploy:execute");
    expect(r.suggestion?.role).toBe("operator");
    expect(r.suggestion?.removes).toEqual(["deploy:production_bypass", "members:manage"]);
  });

  it("explains reads and recent use in plain words", () => {
    const r = memberUse(input());
    expect(useLine(r, "workspace:read", NOW)).toBe("Reading isn't recorded, so V19 can't say when they last did.");
    expect(useLine(r, "deploy:execute", NOW)).toBe("Last used 3 days ago.");
    expect(useLine(r, "members:manage", NOW)).toBe("No recorded use in 90 days.");
  });
});

describe("access map with use", () => {
  const map = (over: Partial<AccessMapInput> = {}) => buildAccessMap({
    members: [
      { id: "m1", label: "dana@x.test", role: "admin", customRole: null, elevation: null },
      { id: "m2", label: "lee@x.test", role: "operator", customRole: null, elevation: null },
    ],
    capabilities, roleCapabilities, roleLabels, customRolesKnown: true, elevationsKnown: true, now: NOW,
    use: { lastUsed: { m1: { "deploy:execute": daysAgo(3) }, m2: { "deploy:execute": daysAgo(1), "github:write": daysAgo(1) } }, joinedAt: { m1: daysAgo(200), m2: daysAgo(200) }, assignableRoles },
    ...over,
  });

  it("rings unused cells and adds one narrower-role suggestion", () => {
    const s = map();
    const dana = s.rows.find((r) => r.member.id === "m1")!;
    expect(dana.cells.filter((c) => c.unused).map((c) => c.capabilityId)).toEqual(["github:write", "deploy:production_bypass", "members:manage"]);
    const need = s.needs.find((n) => n.kind === "unused_access")!;
    expect(need).toMatchObject({ memberId: "m1", capabilityId: "deploy:production_bypass", title: "dana@x.test could be Operator", tone: "wait" });
    expect(s.sub).toContain("1 could do with a narrower role");
  });

  it("says so when use couldn't be read and calls nobody unused", () => {
    const s = map({ use: { lastUsed: null, joinedAt: {}, assignableRoles } });
    expect(s.rows.flatMap((r) => r.cells).some((c) => c.unused)).toBe(false);
    expect(s.needs.some((n) => n.kind === "unused_access")).toBe(false);
    expect(s.caveat).toBe("Recent use couldn't be read just now, so nobody is called unused.");
  });

  it("doesn't judge use while custom roles are unknown", () => {
    const s = map({ customRolesKnown: false });
    expect(s.needs.some((n) => n.kind === "unused_access")).toBe(false);
  });

  it("stays silent about use when no use facts are given", () => {
    const s = map({ use: undefined });
    expect(s.rows.every((r) => r.use === null)).toBe(true);
  });
});
