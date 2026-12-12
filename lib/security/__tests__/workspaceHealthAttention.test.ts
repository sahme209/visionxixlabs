import { describe, expect, it } from "vitest";
import { workspaceHealthAttention } from "../workspaceHealthAttention";
import { workspaceHealth, type WhsInput } from "../workspaceHealth";

const ok = { tone: "ok" as const, headline: "Fine", needs: [] };
const input = (over: Partial<WhsInput> = {}): WhsInput => ({
  sign_in: ok, privileged_access: ok, custom_roles: ok, approvers: ok, audit_trail: ok, webhooks: ok, api_keys: ok, desktop_sessions: ok, left_behind: ok,
  security_alerts: { total: 0, high: 0 }, ...over,
});

describe("workspaceHealthAttention", () => {
  it("makes one item per area that needs someone now, most urgent first", () => {
    const scene = workspaceHealth(input({
      audit_trail: { tone: "bad", headline: "Audit sealing stopped", needs: [{ tone: "bad" }] },
      webhooks: { tone: "bad", headline: "2 webhooks were switched off", needs: [{ tone: "bad" }, { tone: "bad" }, { tone: "wait" }] },
      api_keys: { tone: "wait", headline: "A key is old", needs: [{ tone: "wait" }] },
    }));
    const items = workspaceHealthAttention(scene);
    expect(items).toEqual([
      { id: "health:audit_trail:1", area: "audit_trail", title: "Audit trail: Audit sealing stopped", detail: "1 problem needs you now", problems: 1 },
      { id: "health:webhooks:2", area: "webhooks", title: "Webhooks: 2 webhooks were switched off", detail: "2 problems need you now", problems: 2 },
    ]);
  });

  it("never interrupts for worth-a-look, unread areas or an unread scene", () => {
    const scene = workspaceHealth(input({ api_keys: { tone: "wait", headline: "A key is old", needs: [{ tone: "wait" }] }, sign_in: null, security_alerts: null }));
    expect(workspaceHealthAttention(scene)).toEqual([]);
    expect(workspaceHealthAttention(null)).toEqual([]);
    expect(workspaceHealthAttention(undefined)).toEqual([]);
  });

  it("high security alerts count as needing someone now", () => {
    const items = workspaceHealthAttention(workspaceHealth(input({ security_alerts: { total: 3, high: 1 } })));
    expect(items.map((i) => i.area)).toEqual(["security_alerts"]);
  });

  it("the id changes only when the number of problems changes", () => {
    const one = workspaceHealthAttention({ lines: [{ id: "webhooks", label: "Webhooks", tone: "bad", headline: "x", bad: 1 }] })[0].id;
    const again = workspaceHealthAttention({ lines: [{ id: "webhooks", label: "Webhooks", tone: "bad", headline: "y", bad: 1 }] })[0].id;
    const two = workspaceHealthAttention({ lines: [{ id: "webhooks", label: "Webhooks", tone: "bad", headline: "x", bad: 2 }] })[0].id;
    expect(one).toBe(again);
    expect(two).not.toBe(one);
  });
});
