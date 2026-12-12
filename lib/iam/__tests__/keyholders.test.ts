import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildKeyholders, keyholderNeeds, khCloseUp, khRingOf, secondAdminNeeded, type KhMember } from "../keyholders";
import { renderKeyholders, type KhH } from "../keyholdersRender";

const now = new Date("2026-12-07T12:00:00Z");
const m = (id: string, role: string, activity: KhMember["activity"], extra: Partial<KhMember> = {}): KhMember => ({ id, label: `${id}@acme.test`, role, activity, joinedAt: "2026-06-01T09:00:00Z", lastActiveAt: activity === "active" ? "2026-12-06T08:00:00Z" : activity === "inactive" ? "2026-08-01T08:00:00Z" : null, ...extra });

describe("keyholders", () => {
  it("puts roles on rings from full control outwards", () => {
    expect(["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only", "mystery"].map(khRingOf)).toEqual(["owner", "admin", "doer", "doer", "viewer", "viewer", "viewer"]);
  });

  it("says nothing needs you for a healthy workspace", () => {
    const scene = buildKeyholders({ members: [m("o", "owner", "active", { self: true }), m("a", "admin", "active"), m("r", "read_only", "unknown")], now, width: 900 });
    expect(scene.needs).toEqual([]);
    expect(scene.headline).toBe("2 people can manage everything here");
    expect(scene.sub).toBe("3 people in all. Nothing needs you.");
    expect(scene.dots).toHaveLength(3);
    expect(scene.dots.find((d) => d.id === "o")?.self).toBe(true);
  });

  it("ranks the urgent first: one admin, unused admin power, outside domains, then quieter things", () => {
    const needs = keyholderNeeds({
      now,
      members: [m("o", "owner", "active", { self: true }), m("x", "owner", "inactive"), m("op", "operator", "inactive"), m("d", "read_only", "active", { outsideDomains: true })],
      invites: [{ email: "new@acme.test", role: "operator", sentAt: "2026-11-30T13:00:00Z", expiresAt: "2026-12-07T17:00:00Z" }],
      accessRequests: 2,
    });
    expect(needs.map((n) => n.kind)).toEqual(["inactive_power", "outside_domains", "inactive", "invite_expiring", "access_requests"]);
    expect(needs[0].title).toBe("1 person who can manage everything hasn't been here in 90+ days");
    expect(needs[3].title).toBe("The invitation to new@acme.test stops working in 5 hours");
    expect(needs[4].title).toBe("2 people asked for more access");
  });

  it("asks for a second admin and mentions one already invited", () => {
    const needs = keyholderNeeds({ now, members: [m("o", "owner", "active", { self: true }), m("d", "operator", "active")], invites: [{ email: "b@acme.test", role: "admin", sentAt: "2026-12-06T12:00:00Z", expiresAt: "2026-12-13T12:00:00Z" }] });
    expect(needs[0].kind).toBe("second_admin");
    expect(needs[0].action).toBe("See the invitation");
    expect(needs[0].detail).toMatch(/^1 admin invitation is waiting/);
  });

  it("doesn't call a one-person workspace a problem: inviting is the next setup step (agrees with the Overview)", () => {
    expect(keyholderNeeds({ now, members: [m("o", "owner", "active", { self: true })] })).toEqual([]);
    expect(secondAdminNeeded({ members: 1, managers: 1 })).toBe(false);
    expect(secondAdminNeeded({ members: 2, managers: 1 })).toBe(true);
    expect(secondAdminNeeded({ members: 3, managers: 0 })).toBe(true);
    expect(secondAdminNeeded({ members: 2, managers: 2 })).toBe(false);
  });

  it("never flags the viewer themselves", () => {
    expect(keyholderNeeds({ now, members: [m("me", "admin", "inactive", { self: true, outsideDomains: true }), m("o", "owner", "active")] })).toEqual([]);
  });

  it("folds a crowded ring into +N and keeps flagged people visible", () => {
    const members = [m("o", "owner", "active"), m("a", "admin", "active"), ...Array.from({ length: 60 }, (_, i) => m(`r${String(i).padStart(2, "0")}`, "read_only", i === 59 ? "inactive" : "active"))];
    const scene = buildKeyholders({ members, now, width: 300 });
    const viewers = scene.dots.filter((d) => d.ring === "viewer");
    expect(viewers.length).toBeLessThan(60);
    expect(viewers.some((d) => d.id === "r59")).toBe(true);
    expect(scene.overflow[0].label).toBe(`+${60 - viewers.length}`);
  });

  it("drops invitations whose link already stopped working", () => {
    const scene = buildKeyholders({ now, width: 600, members: [m("o", "owner", "active"), m("a", "admin", "active")], invites: [{ email: "old@acme.test", role: "admin", sentAt: "2026-11-20T12:00:00Z", expiresAt: "2026-11-27T12:00:00Z" }] });
    expect(scene.invited).toBe(0);
    expect(scene.dots.some((d) => d.kind === "invite")).toBe(false);
  });

  it("close-up shows when a person was last here and when they would count as inactive", () => {
    const cu = khCloseUp({ now, timeZone: "UTC", members: [m("a", "admin", "active")] }, "a");
    expect(cu?.title).toBe("a@acme.test · Admin");
    expect(cu?.steps.map((s) => [s.label, s.state])).toEqual([["Joined as Admin", "done"], ["Last used the workspace", "now"], ["Counts as inactive if they don't come back", "next"]]);
    expect(cu?.steps[2].at).toBe("2027-03-06T08:00:00.000Z");
    expect(cu?.facts.find((f) => f.label === "Can")?.value).toBe("manage people");
  });

  it("close-up of an invitation says when the link stops", () => {
    const cu = khCloseUp({ now, timeZone: "UTC", members: [], invites: [{ email: "n@acme.test", role: "operator", sentAt: "2026-12-06T12:00:00Z", expiresAt: "2026-12-13T12:00:00Z" }] }, "invite:n@acme.test");
    expect(cu?.facts[0]).toEqual({ label: "Link left", value: "6 d" });
    expect(khCloseUp({ now, members: [] }, "missing")).toBeNull();
  });

  it("renders rings, dots and the needs list with the caller's next steps", () => {
    const scene = buildKeyholders({ now, width: 900, members: [m("o", "owner", "active", { self: true }), m("x", "admin", "inactive")] });
    const html = renderToStaticMarkup(renderKeyholders(createElement as unknown as KhH, scene, { onSelect: () => undefined, actionFor: (k) => (k === "inactive_power" ? { href: "/control/access?tab=reviews" } : null) }));
    expect(html).toContain("Who holds the keys");
    expect(html).toContain("Full control");
    expect(html).toContain('href="/control/access?tab=reviews"');
    expect(html).toContain("Start an access review");
    expect(html).not.toContain("amber");
  });
});
