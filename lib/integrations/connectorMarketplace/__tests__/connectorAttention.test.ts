import { describe, expect, it } from "vitest";
import { brokenReason, checkedAgo, connectorAttention, type AttentionConnector } from "../connectorAttention";

const remote = { kind: "remote" };
const base = (over: Partial<AttentionConnector>): AttentionConnector => ({ id: "x", name: "X", state: "not_connected", connection: remote, lastCheck: null, request: null, ...over });

describe("connectorAttention", () => {
  const connectors = [
    base({ id: "jira", name: "Jira", request: { at: "2026-12-06T10:00:00Z", note: "release reviews", byYou: false } }),
    base({ id: "linear", name: "Linear", state: "needs_reconnect", lastCheck: { at: "2026-12-07T09:00:00Z", outcome: "needs_credentials" } }),
    base({ id: "notion", name: "Notion", state: "pending_sign_in" }),
    base({ id: "slack", name: "Slack", state: "connected" }),
    base({ id: "local", name: "Local", state: "needs_reconnect", connection: { kind: "local" } }),
  ];

  it("puts broken connections first, then unfinished sign-ins, then team requests", () => {
    const items = connectorAttention({ connectors, canManage: true });
    expect(items.map((i) => i.key)).toEqual(["broken:linear", "sign_in:notion", "request:jira"]);
    expect(items[0]).toMatchObject({ tone: "urgent", title: "Linear stopped working", action: { kind: "connect", label: "Connect again" } });
    expect(items[0].reason).toContain("Its sign-in expired");
    expect(items[2]).toMatchObject({ title: "A teammate asked for Jira", action: { label: "Connect Jira" } });
    expect(items[2].reason).toContain("“release reviews”");
  });

  it("gives members no buttons they can't use and shows only their own requests", () => {
    const mine = base({ id: "figma", name: "Figma", request: { at: "2026-12-05T10:00:00Z", note: null, byYou: true } });
    const items = connectorAttention({ connectors: [...connectors, mine], canManage: false });
    expect(items.every((i) => i.action === null)).toBe(true);
    expect(items.map((i) => i.kind)).toEqual(["broken", "sign_in", "your_request"]);
    expect(items[0].reason).toContain("An owner or admin can reconnect it.");
  });

  it("includes broken servers added by address", () => {
    const items = connectorAttention({ connectors: [], custom: [{ id: "c1", title: "Internal", state: "needs_reconnect", lastCheck: { at: null, outcome: "unreachable" } }], canManage: true });
    expect(items[0]).toMatchObject({ custom: true, title: "Internal stopped working", action: { kind: "open" } });
    expect(items[0].reason).toContain("stopped answering");
  });

  it("is empty when nothing needs anyone", () => {
    expect(connectorAttention({ connectors: [base({ state: "connected" })], canManage: true })).toEqual([]);
  });
});

describe("brokenReason and checkedAgo", () => {
  it("never shows a raw outcome code", () => {
    expect(brokenReason({ at: null, outcome: "weird_code" })).toBe("The last check failed.");
    expect(brokenReason(null)).toBe("The last check failed.");
  });
  it("says how long ago V19 last confirmed the connection", () => {
    const now = Date.parse("2026-12-07T12:00:00Z");
    expect(checkedAgo(null, now)).toBeNull();
    expect(checkedAgo("nope", now)).toBeNull();
    expect(checkedAgo("2026-12-07T11:59:40Z", now)).toBe("Checked just now");
    expect(checkedAgo("2026-12-07T11:55:00Z", now)).toBe("Checked 5 min ago");
    expect(checkedAgo("2026-12-07T09:00:00Z", now)).toBe("Checked 3 h ago");
    expect(checkedAgo("2026-12-06T09:00:00Z", now)).toBe("Checked 1 day ago");
    expect(checkedAgo("2026-12-01T09:00:00Z", now)).toBe("Checked 6 days ago");
  });
});
