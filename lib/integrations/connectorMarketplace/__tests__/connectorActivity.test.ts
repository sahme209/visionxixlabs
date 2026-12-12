import { describe, expect, it } from "vitest";
import { activityLine, activityReason, agoShort, summarizeConnectorActivity } from "../connectorActivity";
import { connectorAttention } from "../connectorAttention";

const now = Date.parse("2026-12-12T12:00:00Z");
const at = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();
const rec = (minsAgo: number, ok: boolean, extra: Record<string, unknown> = {}) => ({ occurredAt: at(minsAgo), outcome: ok ? "success" : "failure", detail: { phase: "result", server: "app.linear/linear", tool: "list_issues", approvedByPerson: false, ...extra } });

describe("connector activity", () => {
  it("counts the last week's results per server, newest first, and ignores attempts and older calls", () => {
    const map = summarizeConnectorActivity([
      rec(5, true), rec(1, false, { error: "mcp_server_unreachable" }), rec(30, true, { tool: "create_issue", approvedByPerson: true }),
      { occurredAt: at(2), outcome: "success", detail: { phase: "attempt", server: "app.linear/linear", tool: "list_issues" } },
      rec(8 * 24 * 60, true),
      { occurredAt: at(3), outcome: "success", detail: { phase: "result", server: "other", tool: "x" } },
    ], now);
    const a = map.get("app.linear/linear")!;
    expect(a).toMatchObject({ calls: 3, failed: 1, approved: 1, lastAt: at(1), failingStreak: 1 });
    expect(a.recent.map((e) => e.tool)).toEqual(["list_issues", "list_issues", "create_issue"]);
    expect(a.recent[0]).toMatchObject({ ok: false, reason: "The server didn't answer in time." });
    expect(map.get("other")?.calls).toBe(1);
    expect(activityLine(a)).toBe("3 calls this week · 1 failed");
    expect(activityLine(null)).toBeNull();
  });
  it("says what went wrong in plain words and never shows a raw code", () => {
    expect(activityReason("connector_sign_in_expired: an admin needs to connect it again")).toBe("The sign-in expired.");
    expect(activityReason("something_new")).toBe("The call didn't complete.");
    expect(activityReason(undefined)).toBeNull();
    expect(agoShort(at(0), now)).toBe("just now");
    expect(agoShort(at(90), now)).toBe("1 h ago");
  });
  it("puts a connected connector whose last 3 calls failed under Needs you, right after broken ones", () => {
    const activity = summarizeConnectorActivity([rec(1, false, { error: "mcp_tool_failed" }), rec(2, false), rec(3, false), rec(4, true)], now).get("app.linear/linear")!;
    expect(activity.failingStreak).toBe(3);
    const base = { connection: { kind: "remote" }, lastCheck: null, request: null };
    const items = connectorAttention({ canManage: true, connectors: [
      { ...base, id: "linear", name: "Linear", state: "connected", activity },
      { ...base, id: "jira", name: "Jira", state: "needs_reconnect" },
    ] });
    expect(items.map((i) => i.kind)).toEqual(["broken", "failing"]);
    expect(items[1]).toMatchObject({ title: "The Agent's calls to Linear keep failing", action: { kind: "connect", label: "Check again" } });
    expect(items[1].reason).toContain("The tool reported an error.");
    const member = connectorAttention({ canManage: false, connectors: [{ ...base, id: "linear", name: "Linear", state: "connected", activity: { ...activity, failingStreak: 2 } }] });
    expect(member).toEqual([]);
  });
});
