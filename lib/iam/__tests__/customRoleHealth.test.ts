import { describe, expect, it } from "vitest";
import { customRoleHealth, ROLES_HREF, type CrhMember } from "../customRoleHealth";

const member = (over: Partial<CrhMember> & { userId: string }): CrhMember => ({ label: `${over.userId}@x.test`, role: "operator", roleLabel: "Operator", customRoleId: null, ...over });
const noDeploy = { id: "r1", name: "No deploy", removed: ["deploy:execute"] };

describe("customRoleHealth", () => {
  it("is quiet when every custom role exists and applies as set", () => {
    const s = customRoleHealth({ roles: [noDeploy], members: [member({ userId: "a", customRoleId: "r1" }), member({ userId: "b" })] });
    expect(s.tone).toBe("ok");
    expect(s.needs).toEqual([]);
    expect(s.sub).toBe("1 custom role, given to 1 person.");
  });

  it("is red for someone whose custom role no longer exists, with a Clear it for them", () => {
    const s = customRoleHealth({ roles: [noDeploy], members: [member({ userId: "a", customRoleId: "gone" })] });
    expect(s.tone).toBe("bad");
    expect(s.headline).toBe("1 person is refused because a custom role is gone");
    expect(s.needs[0]).toMatchObject({ kind: "role_missing", tone: "bad", action: "Clear it", clearUserId: "a", title: "a@x.test is refused until their custom role is cleared" });
  });

  it("names an owner or admin still narrowed by a custom role from before a promotion", () => {
    const s = customRoleHealth({ roles: [noDeploy], members: [member({ userId: "adm", role: "admin", roleLabel: "Admin", customRoleId: "r1" })] });
    expect(s.tone).toBe("wait");
    expect(s.needs).toHaveLength(1);
    expect(s.needs[0]).toMatchObject({ kind: "owner_admin_narrowed", clearUserId: "adm", title: "adm@x.test is Admin but their custom role No deploy still applies" });
    expect(s.needs[0].detail).toContain("still removes deploy.");
    expect(s.needs[0].detail).toContain("Clearing it gives them everything Admin can do.");
  });

  it("says who can't see the workspace, and links to custom roles rather than clearing", () => {
    const hide = { id: "r2", name: "Bots", removed: ["workspace:read", "github:write"] };
    const s = customRoleHealth({ roles: [hide], members: ["a", "b", "c", "d"].map((u) => member({ userId: u, customRoleId: "r2" })) });
    expect(s.tone).toBe("wait");
    expect(s.needs).toEqual([expect.objectContaining({ kind: "cannot_see", href: ROLES_HREF, title: "a@x.test, b@x.test, c@x.test and 1 more can't see the workspace" })]);
    expect(s.needs[0].clearUserId).toBeUndefined();
    expect(s.needs[0].detail).toContain("these 4 people");
  });

  it("orders gone roles first and doesn't count an admin under the can't-see line twice", () => {
    const hide = { id: "r2", name: "Bots", removed: ["workspace:read"] };
    const s = customRoleHealth({ roles: [hide], members: [
      member({ userId: "adm", role: "admin", roleLabel: "Admin", customRoleId: "r2" }),
      member({ userId: "x", customRoleId: "gone" }),
    ] });
    expect(s.needs.map((n) => n.kind)).toEqual(["role_missing", "owner_admin_narrowed"]);
  });
});
