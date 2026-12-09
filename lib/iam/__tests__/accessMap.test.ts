import { describe, expect, it } from "vitest";
import { buildAccessMap, explainCell, type AccessMapInput, type AmMember } from "../accessMap";

const capabilities = [
  { id: "workspace:read", label: "See the workspace" },
  { id: "deploy:execute", label: "Deploy" },
  { id: "deploy:production_bypass", label: "Emergency production bypass" },
  { id: "members:manage", label: "Manage members" },
];
const all = capabilities.map((c) => c.id);
const roleCapabilities = { owner: all, admin: all, operator: ["workspace:read", "deploy:execute"], read_only: ["workspace:read"] };
const roleLabels = { owner: "Owner", admin: "Admin", operator: "Operator", read_only: "Read-only" };
const m = (id: string, role: string, extra: Partial<AmMember> = {}): AmMember => ({ id, label: `${id}@x.test`, role, customRole: null, elevation: null, ...extra });
const input = (members: AmMember[], over: Partial<AccessMapInput> = {}): AccessMapInput => ({ members, capabilities, roleCapabilities, roleLabels, customRolesKnown: true, elevationsKnown: true, now: Date.parse("2026-12-08T12:00:00Z"), ...over });

describe("explainCell", () => {
  it("grants from the built-in role", () => {
    const c = explainCell(m("o", "operator"), capabilities[1], input([]));
    expect(c).toMatchObject({ can: true, state: "role", after: null });
    expect(c.steps).toHaveLength(1);
  });

  it("adds through an elevation and says what happens when it ends", () => {
    const c = explainCell(m("o", "operator", { elevation: { role: "admin", endsAt: "2026-12-08T15:40:00Z", breakGlass: false } }), capabilities[3], input([]));
    expect(c).toMatchObject({ can: true, state: "elevated", after: { at: "2026-12-08T15:40:00Z", can: false } });
    expect(c.steps[1]).toMatchObject({ layer: "elevation", effect: "adds", title: "Time-limited Admin until 15:40 UTC" });
  });

  it("applies the custom role after the elevation, the same order as the request check", () => {
    const c = explainCell(m("o", "operator", { customRole: { name: "No bypass", removed: ["deploy:production_bypass"] }, elevation: { role: "admin", endsAt: "2026-12-08T15:40:00Z", breakGlass: false } }), capabilities[2], input([]));
    expect(c).toMatchObject({ can: false, state: "removed", after: null });
    expect(c.steps.map((s) => s.effect)).toEqual(["lacks", "adds", "removes"]);
  });

  it("says a custom role removal changes nothing when the role lacks it anyway", () => {
    const c = explainCell(m("o", "operator", { customRole: { name: "No bypass", removed: ["deploy:production_bypass"] } }), capabilities[2], input([]));
    expect(c.state).toBe("none");
    expect(c.steps[1]).toMatchObject({ effect: "unchanged" });
  });
});

describe("buildAccessMap", () => {
  it("counts holders per capability and sorts the most powerful people first", () => {
    const s = buildAccessMap(input([m("r", "read_only"), m("o", "operator"), m("a", "owner")]));
    expect(s.rows.map((r) => r.member.id)).toEqual(["a", "o", "r"]);
    expect(s.capabilities.map((c) => c.holders)).toEqual([3, 2, 1, 1]);
    expect(s.sub).toBe("1 can bypass production gates");
    expect(s.needs).toEqual([]);
    expect(s.caveat).toBeNull();
  });

  it("flags break-glass first, then wide bypass, then elevations, then custom roles that do nothing", () => {
    const s = buildAccessMap(input([
      m("a", "owner"), m("b", "admin"), m("c", "admin"),
      m("d", "operator", { elevation: { role: "admin", endsAt: "2026-12-08T13:00:00Z", breakGlass: true } }),
      m("e", "read_only", { elevation: { role: "operator", endsAt: "2026-12-08T14:00:00Z", breakGlass: false } }),
      m("f", "operator", { customRole: { name: "No bypass", removed: ["deploy:production_bypass"] } }),
    ]));
    expect(s.needs.map((n) => n.kind)).toEqual(["break_glass", "wide_bypass", "elevated_power", "custom_role_no_effect"]);
    expect(s.needs[0]).toMatchObject({ tone: "bad", memberId: "d", capabilityId: "deploy:production_bypass" });
    expect(s.needs[1].title).toBe("4 people can bypass production gates");
    expect(s.needs[2]).toMatchObject({ memberId: "e", capabilityId: "deploy:execute", title: "e@x.test can deploy until 14:00 UTC" });
    expect(s.needs[3].title).toBe("No bypass changes nothing for f@x.test");
  });

  it("says when a layer couldn't be read instead of guessing", () => {
    const s = buildAccessMap(input([m("a", "owner")], { elevationsKnown: false }));
    expect(s.caveat).toBe("Time-limited access couldn't be read just now, so the map shows built-in roles and custom roles only.");
    const both = buildAccessMap(input([m("a", "owner")], { elevationsKnown: false, customRolesKnown: false }));
    expect(both.caveat).toBe("Custom roles and time-limited access couldn't be read just now, so the map shows built-in roles only.");
  });
});
