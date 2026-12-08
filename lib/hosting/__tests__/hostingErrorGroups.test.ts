import { describe, expect, it } from "vitest";
import { fingerprint, groupErrorLines, isStackFrame, issueAlertSummary, issuesSentence, issueTitle, messageOf, normalizeError, parseIssueFilters, sightingAlerts, sightingChange } from "@/lib/hosting/hostingErrorGroups";

describe("error fingerprints", () => {
  it("treats the same error with different ids, numbers, times and addresses as one issue", () => {
    const a = fingerprint("2026-12-08T09:01:02.123Z Error: order 18233 failed for user 3f2a1c9e-1111-4c4c-9d9d-0123456789ab: connect ECONNREFUSED 10.0.3.4:5432");
    const b = fingerprint("2026-12-08T10:44:59.001Z Error: order 9 failed for user 7d2a1c9e-2222-4c4c-9d9d-ba9876543210: connect ECONNREFUSED 10.0.3.9:5432");
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).toBe(b);
  });
  it("treats provider ids with letters and digits as ids", () => {
    expect(fingerprint("Error: Stripe webhook signature mismatch for event evt_1QxYz2AbCdEf"))
      .toBe(fingerprint("Error: Stripe webhook signature mismatch for event evt_1Qy3TT77pQrS"));
    expect(fingerprint("Error: job 9f3k2m1q8z7x failed")).toBe(fingerprint("Error: job a1b2c3d4e5f6 failed"));
  });
  it("keeps different errors apart", () => {
    expect(fingerprint("Error: payment declined")).not.toBe(fingerprint("Error: payment timeout"));
    expect(fingerprint("TypeError: x is undefined")).not.toBe(fingerprint("RangeError: x is undefined"));
  });
  it("ignores quoted values, emails, hex and query strings", () => {
    expect(fingerprint(`Error: no user "alice" (alice@example.com) at https://api.example.com/v1/users/123?x=1 hash 9fa3c2b1d0`))
      .toBe(fingerprint(`Error: no user "bob" (bob@example.org) at https://api.example.com/v1/users/77?y=2 hash 00ff00ff00ff`));
  });
  it("reads JSON logs by their message and error name", () => {
    const a = fingerprint(JSON.stringify({ level: "error", time: 1765184400000, reqId: "req-1", msg: "db query failed", err: { type: "PgError", message: "x" } }));
    const b = fingerprint(JSON.stringify({ level: 50, time: 1765184999999, reqId: "req-99", msg: "db query failed", err: { type: "PgError" } }));
    expect(a).toBe(b);
    expect(messageOf(JSON.stringify({ msg: "boom", err: { type: "TypeError" } }))).toBe("TypeError: boom");
    expect(messageOf(JSON.stringify({ error: { name: "Error", message: "Error: bad" } }))).toBe("Error: bad");
  });
  it("never starts an issue from a stack frame or a line with nothing left", () => {
    expect(isStackFrame("    at Object.<anonymous> (/app/error.js:3:9)")).toBe(true);
    expect(isStackFrame('  File "/app/main.py", line 4, in <module>')).toBe(true);
    expect(isStackFrame("Traceback (most recent call last):")).toBe(true);
    expect(fingerprint("    at handler (/app/error.js:3:9)")).toBeNull();
    expect(fingerprint("12345")).toBeNull();
    expect(fingerprint("   ")).toBeNull();
    expect(isStackFrame("Error: real")).toBe(false);
  });
  it("normalizes to lower case with placeholders", () => {
    expect(normalizeError("[2026-12-08 09:00:01] ERROR Timeout after 3000 ms on 'orders'")).toBe("error timeout after <n> ms on <str>");
  });
});

describe("issue titles", () => {
  it("drops the leading time and keeps at most 160 characters", () => {
    expect(issueTitle("2026-12-08T09:01:02Z Error: boom")).toBe("Error: boom");
    expect(issueTitle("Error: " + "x".repeat(300)).length).toBe(158);
  });
});

describe("grouping one minute", () => {
  it("counts each issue per environment and keeps the newest release", () => {
    const at = (s: number) => new Date(Date.UTC(2026, 11, 8, 9, 0, s));
    const g = groupErrorLines([
      { slot: "web-prod", text: "Error: order 1 failed", at: at(1), rolloutId: "r1" },
      { slot: "web-prod", text: "    at x (/a.js:1:2)", at: at(1), rolloutId: "r1" },
      { slot: "web-prod", text: "Error: order 2 failed", at: at(5), rolloutId: "r2" },
      { slot: "web-staging", text: "Error: order 3 failed", at: at(2), rolloutId: "r3" },
      { slot: "web-prod", text: "Error: other", at: at(3), rolloutId: "r1" },
    ]);
    expect(g).toHaveLength(3);
    expect(g[0]).toMatchObject({ slot: "web-prod", count: 2, title: "Error: order 1 failed", rolloutId: "r2" });
    expect(g[0]!.lastAt).toEqual(at(5));
    expect(g[1]).toMatchObject({ slot: "web-staging", count: 1 });
    expect(g[2]).toMatchObject({ slot: "web-prod", title: "Error: other", count: 1 });
  });
});

describe("sightings and alerts", () => {
  it("says new, back or seen, and never alerts for ignored issues", () => {
    expect(sightingChange(null)).toBe("new");
    expect(sightingChange({ status: "resolved" })).toBe("regressed");
    expect(sightingChange({ status: "open" })).toBe("seen");
    expect(sightingChange({ status: "ignored" })).toBe("seen");
    expect(sightingAlerts("new", null)).toBe(true);
    expect(sightingAlerts("regressed", "resolved")).toBe(true);
    expect(sightingAlerts("seen", "open")).toBe(false);
    expect(sightingAlerts("new", "ignored")).toBe(false);
  });
  it("writes the alert sentence", () => {
    expect(issueAlertSummary("new", "Error: boom", "abc1234", 0)).toBe("A new error appeared in release abc1234: Error: boom");
    expect(issueAlertSummary("regressed", "Error: boom", null, 2)).toBe("An error marked resolved came back: Error: boom (and 2 more this minute; see Logs → Errors)");
  });
});

describe("filters and sentence", () => {
  it("falls back to safe defaults", () => {
    expect(parseIssueFilters(new URLSearchParams("status=x&environment=../a&sort=zzz"))).toEqual({ status: "open", environment: "all", find: "", sort: "last" });
    expect(parseIssueFilters(new URLSearchParams("status=all&environment=env_1&sort=count&find=time%20out"))).toEqual({ status: "all", environment: "env_1", find: "time out", sort: "count" });
  });
  it("says what the list holds and that counts are a floor", () => {
    expect(issuesSentence({ open: 0, resolved: 0, ignored: 0, newToday: 0 })).toMatch(/^No errors in the last 30 days/);
    expect(issuesSentence({ open: 3, resolved: 1, ignored: 0, newToday: 2 })).toBe("3 open issues, 2 new in the last 24 hours, 1 resolved. Counts are at least this many: at most 60 lines a minute are kept per environment, errors first.");
  });
});
