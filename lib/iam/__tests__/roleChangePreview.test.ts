import { describe, expect, it } from "vitest";
import { previewRoleChange, type RoleChangeInput } from "../roleChangePreview";

const capabilities = [
  { id: "workspace:read", label: "See the workspace" },
  { id: "deploy:execute", label: "Deploy" },
  { id: "deploy:production_bypass", label: "Emergency production bypass" },
  { id: "members:manage", label: "Manage members" },
];
const roleCapabilities = {
  viewer: ["workspace:read"],
  read_only: ["workspace:read"],
  operator: ["workspace:read", "deploy:execute"],
  admin: ["workspace:read", "deploy:execute", "deploy:production_bypass", "members:manage"],
};
const roleLabels = { viewer: "Viewer", read_only: "Read-only", operator: "Operator", admin: "Admin" };
const base = (over: Partial<RoleChangeInput> & { to: string }): RoleChangeInput => ({
  member: { id: "m1", label: "a@x.test", role: "operator", customRole: null, elevation: null },
  capabilities, roleCapabilities, roleLabels, otherBypassHolders: 1, ...over,
});

describe("previewRoleChange", () => {
  it("says nothing changes for the same role", () => {
    const r = previewRoleChange(base({ to: "operator" }));
    expect(r.changed).toBe(false);
    expect(r.sentence).toBe("Still Operator. Nothing changes.");
  });

  it("lists losses on a downgrade", () => {
    const r = previewRoleChange(base({ to: "viewer" }));
    expect(r.losses.map((c) => c.id)).toEqual(["deploy:execute"]);
    expect(r.gains).toEqual([]);
    expect(r.sentence).toBe("As Viewer they lose deploy.");
  });

  it("lists gains and counts bypass holders on an upgrade", () => {
    const r = previewRoleChange(base({ to: "admin" }));
    expect(r.gains.map((c) => c.id)).toEqual(["deploy:production_bypass", "members:manage"]);
    expect(r.sentence).toBe("As Admin they gain emergency production bypass and manage members.");
    expect(r.notes).toEqual([{ tone: "info", text: "That makes 2 people who can bypass production gates." }]);
  });

  it("flags more than three bypass holders", () => {
    const r = previewRoleChange(base({ to: "admin", otherBypassHolders: 3 }));
    expect(r.notes[0]).toEqual({ tone: "bad", text: "That makes 4 people who can bypass production gates, more than 3." });
  });

  it("says when the bypass count is unknown", () => {
    const r = previewRoleChange(base({ to: "admin", otherBypassHolders: null }));
    expect(r.notes[0].tone).toBe("wait");
  });

  it("keeps custom role removals out of the gains and names them", () => {
    const r = previewRoleChange(base({ to: "operator", member: { id: "m1", label: "a", role: "read_only", customRole: { name: "No deploy", removed: ["deploy:execute"] }, elevation: null } }));
    expect(r.gains).toEqual([]);
    expect(r.keptOff.map((c) => c.id)).toEqual(["deploy:execute"]);
    expect(r.notes).toEqual([{ tone: "info", text: "Their custom role No deploy still removes deploy." }]);
  });

  it("says a move to admin ends the custom role, and counts what it gives back", () => {
    const r = previewRoleChange(base({ to: "admin", member: { id: "m1", label: "a", role: "operator", customRole: { name: "No bypass", removed: ["deploy:production_bypass"] }, elevation: null } }));
    expect(r.gains.map((c) => c.id)).toEqual(["deploy:production_bypass", "members:manage"]);
    expect(r.keptOff).toEqual([]);
    expect(r.notes[0]).toEqual({ tone: "info", text: "Their custom role No bypass ends: owners and admins keep their full role." });
  });

  it("says when a custom role already covers the whole difference", () => {
    const r = previewRoleChange(base({ to: "operator", member: { id: "m1", label: "a", role: "viewer", customRole: { name: "Read only", removed: ["deploy:execute"] }, elevation: null } }));
    expect(r.changed).toBe(true);
    expect(r.sentence).toBe("As Operator nothing they can do changes.");
  });

  it("says an active elevation keeps losses until it ends", () => {
    const r = previewRoleChange(base({ to: "viewer", member: { id: "m1", label: "a", role: "operator", customRole: null, elevation: { role: "admin", endsAt: "2026-12-08T15:30:00.000Z", breakGlass: false } } }));
    expect(r.notes).toEqual([{ tone: "wait", text: "Their time-limited Admin access keeps deploy until 15:30 UTC. End it on Privileged access to take it away now." }]);
  });
});
