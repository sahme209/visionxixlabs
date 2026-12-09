import { describe, expect, it } from "vitest";
import { directoryMatch, directoryRoleFor, type DirectoryMatchInput, type DmGroup } from "../directoryMatch";

const labels = { owner: "Owner", admin: "Admin", operator: "Operator", security_reviewer: "Security reviewer", finance_viewer: "Finance viewer", read_only: "Read only" };
const base = (over: Partial<DirectoryMatchInput> = {}): DirectoryMatchInput => ({
  members: [
    { id: "m1", email: "owner@acme.test", role: "owner", self: true },
    { id: "m2", email: "dana@acme.test", role: "operator" },
  ],
  identities: [
    { id: "i1", email: "owner@acme.test", active: true, deprovisionedAt: null },
    { id: "i2", email: "Dana@Acme.test", active: true, deprovisionedAt: null },
  ],
  groups: [],
  roleLabels: labels,
  ...over,
});

describe("directoryMatch", () => {
  it("says nothing when no one is active in the directory (provisioning not in use)", () => {
    expect(directoryMatch(base({ identities: [] })).inUse).toBe(false);
    expect(directoryMatch(base({ identities: [{ id: "i1", email: "owner@acme.test", active: false, deprovisionedAt: null }] })).inUse).toBe(false);
  });

  it("matches by email case-insensitively and says all match", () => {
    const s = directoryMatch(base());
    expect(s.inUse).toBe(true);
    expect(s.findings).toEqual([]);
    expect(s.headline).toBe("All 2 people match your directory");
    expect(s.sub).toMatch(/reaches everyone here/);
  });

  it("flags a member the directory turned off as bad, first, with the date", () => {
    const s = directoryMatch(base({ identities: [
      { id: "i1", email: "owner@acme.test", active: true, deprovisionedAt: null },
      { id: "i2", email: "dana@acme.test", active: false, deprovisionedAt: "2026-12-01T10:00:00.000Z" },
    ] }));
    expect(s.findings[0]).toMatchObject({ kind: "turned_off_still_in", tone: "bad", memberId: "m2", action: "remove" });
    expect(s.findings[0].title).toContain("on 2026-12-01");
    expect(s.headline).toBe("1 of 2 people match your directory");
    expect(s.sub).toContain("1 turned off there still has access");
  });

  it("prefers an active identity over a turned-off one for the same email", () => {
    const s = directoryMatch(base({ identities: [
      { id: "i1", email: "owner@acme.test", active: true, deprovisionedAt: null },
      { id: "old", email: "dana@acme.test", active: false, deprovisionedAt: "2026-01-01T00:00:00.000Z" },
      { id: "i2", email: "dana@acme.test", active: true, deprovisionedAt: null },
    ] }));
    expect(s.findings).toEqual([]);
  });

  it("flags members outside the directory; owners and yourself only get a check", () => {
    const s = directoryMatch(base({
      members: [...base().members, { id: "m3", email: "contractor@other.test", role: "admin" }, { id: "m4", email: "breakglass@acme.test", role: "owner" }],
    }));
    const byId = Object.fromEntries(s.findings.map((f) => [f.memberId, f]));
    expect(byId.m3).toMatchObject({ kind: "not_in_directory", action: "remove", tone: "wait" });
    expect(byId.m3.detail).toContain("Admin here");
    expect(byId.m4).toMatchObject({ kind: "not_in_directory", action: "check" });
    expect(byId.m4.detail).toMatch(/emergency owner/);
    const self = directoryMatch(base({ identities: [{ id: "i2", email: "dana@acme.test", active: true, deprovisionedAt: null }], members: [{ id: "m1", email: "me@acme.test", role: "admin", self: true }, base().members[1]] }));
    expect(self.findings[0]).toMatchObject({ memberId: "m1", action: "check" });
  });

  it("an owner turned off in the directory is a check, never a remove", () => {
    const s = directoryMatch(base({ identities: [
      { id: "i1", email: "owner@acme.test", active: false, deprovisionedAt: null },
      { id: "i2", email: "dana@acme.test", active: true, deprovisionedAt: null },
    ] }));
    expect(s.findings[0]).toMatchObject({ memberId: "m1", action: "check" });
    expect(s.findings[0].detail).toMatch(/never suspends an owner/);
  });

  it("flags a role that differs from the mapped group, naming the group, and offers the directory role", () => {
    const groups: DmGroup[] = [{ displayName: "Platform", memberIds: ["i2"], mappedRole: "admin" }];
    const s = directoryMatch(base({ groups }));
    expect(s.findings[0]).toMatchObject({ kind: "role_differs", action: "role", directoryRole: "admin" });
    expect(s.findings[0].title).toBe("dana@acme.test is Operator here, Admin in your directory");
    expect(s.findings[0].detail).toContain("Their group Platform gives Admin");
    expect(s.findings[0].detail).toMatch(/Governance enrollment/);
    expect(s.headline).toBe("1 of 2 people match your directory");
    const lower = directoryMatch(base({ groups: [{ displayName: "Viewers", memberIds: ["i2"], mappedRole: "read_only" }] }));
    expect(lower.findings[0].detail).toMatch(/changed by hand/);
  });

  it("never flags owners or yourself for role differences, nor unmapped groups", () => {
    const groups: DmGroup[] = [{ displayName: "Everyone", memberIds: ["i1", "i2"], mappedRole: "read_only" }, { displayName: "Ops", memberIds: ["i2"], mappedRole: null }];
    const s = directoryMatch(base({ groups, members: [base().members[0], { id: "m2", email: "dana@acme.test", role: "read_only" }] }));
    expect(s.findings).toEqual([]);
  });

  it("counts people active in the directory who haven't joined", () => {
    const s = directoryMatch(base({ identities: [...base().identities, { id: "i3", email: "new@acme.test", active: true, deprovisionedAt: null }, { id: "i4", email: "gone@acme.test", active: false, deprovisionedAt: null }] }));
    expect(s.notJoined).toBe(1);
    expect(s.sub).toContain("1 in your directory hasn't joined yet");
  });

  it("orders turned off, then outside, then role differences", () => {
    const s = directoryMatch(base({
      members: [...base().members, { id: "m3", email: "x@other.test", role: "operator" }, { id: "m5", email: "e@acme.test", role: "read_only" }],
      identities: [...base().identities, { id: "i5", email: "e@acme.test", active: false, deprovisionedAt: null }],
      groups: [{ displayName: "Platform", memberIds: ["i2"], mappedRole: "admin" }],
    }));
    expect(s.findings.map((f) => f.kind)).toEqual(["turned_off_still_in", "not_in_directory", "role_differs"]);
  });
});

describe("directoryRoleFor", () => {
  it("the most privileged mapped group wins, ties by name", () => {
    const groups: DmGroup[] = [
      { displayName: "B", memberIds: ["i"], mappedRole: "operator" },
      { displayName: "A", memberIds: ["i"], mappedRole: "operator" },
      { displayName: "C", memberIds: ["i"], mappedRole: "read_only" },
      { displayName: "D", memberIds: ["i"], mappedRole: "nonsense" },
    ];
    expect(directoryRoleFor("i", groups)).toEqual({ role: "operator", group: "A" });
    expect(directoryRoleFor("x", groups)).toBeNull();
  });
});
