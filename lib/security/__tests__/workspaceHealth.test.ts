import { describe, expect, it } from "vitest";
import { AREAS, workspaceHealth, type WhsInput, type WhsScene } from "../workspaceHealth";

const ok = (headline = "Fine"): WhsScene => ({ tone: "ok", headline, needs: [] });
const all = (over: Partial<WhsInput> = {}): WhsInput => ({
  sign_in: ok(), privileged_access: ok(), custom_roles: ok(), approvers: ok(), audit_trail: ok(), webhooks: ok(), api_keys: ok(), desktop_sessions: ok(), left_behind: ok(),
  security_alerts: { total: 0, high: 0 }, ...over,
});

describe("workspaceHealth", () => {
  it("is all clear only when every area was read and clear", () => {
    const s = workspaceHealth(all());
    expect(s.tone).toBe("ok");
    expect(s.headline).toBe("Every workspace check is clear");
    expect(s.sub).toBe(`${AREAS.length} of ${AREAS.length} clear.`);
    expect(s.lines.map((l) => l.id)).toEqual(AREAS.map((a) => a.id));
  });

  it("never calls an unread area clear and says which ones it couldn't read", () => {
    const s = workspaceHealth(all({ webhooks: null, security_alerts: null }));
    expect(s.tone).toBe("unknown");
    expect(s.headline).toBe("No problems found, but 2 checks couldn't be read");
    expect(s.unknown).toEqual(["Webhooks", "Security alerts"]);
    expect(s.sub).toContain("Not known right now: Webhooks, Security alerts.");
    const wh = s.lines.find((l) => l.id === "webhooks")!;
    expect(wh).toMatchObject({ tone: "unknown", headline: "Not known right now", href: "/control/webhooks" });
  });

  it("puts areas that need you first, then worth a look, then unknown, then clear", () => {
    const s = workspaceHealth(all({
      webhooks: { tone: "wait", headline: "1 webhook problem to look at", needs: [{ tone: "wait" }] },
      approvers: { tone: "bad", headline: "A rule can't be met", needs: [{ tone: "bad" }, { tone: "wait" }] },
      left_behind: null,
    }));
    expect(s.lines.slice(0, 3).map((l) => l.id)).toEqual(["approvers", "webhooks", "left_behind"]);
    expect(s.tone).toBe("bad");
    expect(s.headline).toBe("1 area needs you now, 1 area worth a look");
    expect(s.lines[0]).toMatchObject({ bad: 1, wait: 1, href: "/control/governance#approver-coverage" });
  });

  it("links a clear area to a section that is always on its page", () => {
    const s = workspaceHealth(all());
    expect(s.lines.find((l) => l.id === "audit_trail")!.href).toBe("#audit-events-heading");
    expect(s.lines.find((l) => l.id === "sign_in")!.href).toBe("/control/settings?section=security#company-sign-in-heading");
  });

  it("counts unchecked security alerts, high ones as needing you", () => {
    const high = workspaceHealth(all({ security_alerts: { total: 3, high: 1 } })).lines[0];
    expect(high).toMatchObject({ id: "security_alerts", tone: "bad", headline: "3 security alerts not checked yet, 1 high", bad: 1, wait: 2 });
    const low = workspaceHealth(all({ security_alerts: { total: 1, high: 0 } }));
    expect(low.lines[0]).toMatchObject({ tone: "wait", headline: "1 security alert not checked yet" });
    expect(low.headline).toBe("1 area worth a look");
  });

  it("links custom roles and desktop sessions to their health cards when they need a look", () => {
    const wait: WhsScene = { tone: "wait", headline: "x", needs: [{ tone: "wait" }] };
    const s = workspaceHealth(all({ custom_roles: wait, desktop_sessions: wait }));
    expect(s.lines.find((l) => l.id === "custom_roles")).toMatchObject({ label: "Custom roles", href: "/control/members#custom-role-health" });
    expect(s.lines.find((l) => l.id === "desktop_sessions")).toMatchObject({ label: "Desktop sessions", href: "#organization-sessions-heading" });
    const clear = workspaceHealth(all());
    expect(clear.lines.find((l) => l.id === "desktop_sessions")!.href).toBe("#organization-sessions-heading");
  });

  it("plural headline for several areas", () => {
    const bad: WhsScene = { tone: "bad", headline: "x", needs: [{ tone: "bad" }] };
    expect(workspaceHealth(all({ sign_in: bad, webhooks: bad })).headline).toBe("2 areas need you now");
  });
});

describe("cockpitPath", () => {
  it("makes Audit & security anchors absolute and leaves page paths alone", async () => {
    const { cockpitPath } = await import("../workspaceHealth");
    expect(cockpitPath("#audit-trail-health")).toBe("/control/audit-security#audit-trail-health");
    expect(cockpitPath("/control/members#left-behind")).toBe("/control/members#left-behind");
  });
});
