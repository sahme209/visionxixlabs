import { describe, expect, it } from "vitest";
import { dueBy, everyWords, heartbeatState, heartbeatStep, pingKind, pingUrl, renderHeartbeatAlert, TOKEN_RE, validateHeartbeat } from "../watchHeartbeats";

const t0 = new Date("2026-12-12T00:00:00Z");
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
const facts = (o: Partial<Parameters<typeof heartbeatState>[0]> = {}) => ({ createdAt: t0, lastOkAt: null, lastFailAt: null, everyMinutes: 60, graceMinutes: 10, ...o });

describe("V19 Watch heartbeats", () => {
  it("validates name, schedule and grace", () => {
    expect(validateHeartbeat({ name: " Backup ", everyMinutes: 1440, graceMinutes: 30 })).toEqual({ ok: true, value: { name: "Backup", everyMinutes: 1440, graceMinutes: 30, enabled: true } });
    expect(validateHeartbeat({ name: "a\nb", everyMinutes: 60, graceMinutes: 5 })).toEqual({ ok: false, error: "name_invalid" });
    expect(validateHeartbeat({ name: "x", everyMinutes: 0, graceMinutes: 5 })).toEqual({ ok: false, error: "every_invalid" });
    expect(validateHeartbeat({ name: "x", everyMinutes: 43_201, graceMinutes: 5 })).toEqual({ ok: false, error: "every_invalid" });
    expect(validateHeartbeat({ name: "x", everyMinutes: 60, graceMinutes: 1.5 })).toEqual({ ok: false, error: "grace_invalid" });
    expect(validateHeartbeat({ name: "x", everyMinutes: 60, graceMinutes: 5, enabled: false })).toMatchObject({ ok: true, value: { enabled: false } });
  });

  it("reads the ping kind", () => {
    expect([null, "", "ok", "success", "fail", "failed", "start", "maybe"].map((s) => pingKind(s))).toEqual(["ok", "ok", "ok", "ok", "fail", "fail", "start", null]);
  });

  it("decides waiting, up, late and failed", () => {
    expect(heartbeatState(facts(), at(69))).toBe("waiting");
    expect(heartbeatState(facts(), at(71))).toBe("late");
    expect(heartbeatState(facts({ lastOkAt: at(50) }), at(119))).toBe("up");
    expect(dueBy(facts({ lastOkAt: at(50) }))).toEqual(at(120));
    expect(heartbeatState(facts({ lastOkAt: at(50) }), at(121))).toBe("late");
    expect(heartbeatState(facts({ lastOkAt: at(50), lastFailAt: at(55) }), at(56))).toBe("failed");
    expect(heartbeatState(facts({ lastOkAt: at(56), lastFailAt: at(55) }), at(57))).toBe("up");
  });

  it("alerts once per bad stretch", () => {
    expect(heartbeatStep("up", "late")).toBe("down");
    expect(heartbeatStep("waiting", "failed")).toBe("down");
    expect(heartbeatStep("late", "failed")).toBe("none");
    expect(heartbeatStep("failed", "late")).toBe("none");
    expect(heartbeatStep("late", "up")).toBe("recovered");
    expect(heartbeatStep("waiting", "up")).toBe("none");
  });

  it("words schedules and alerts without guessing a cause", () => {
    expect([1, 15, 60, 180, 1440, 10080].map(everyWords)).toEqual(["every minute", "every 15 minutes", "every hour", "every 3 hours", "every day", "every 7 days"]);
    const late = renderHeartbeatAlert({ id: "h1", state: "down", reason: "late", service: "Reports", environment: "Production", heartbeat: "Nightly <export>", everyMinutes: 1440, graceMinutes: 30, lastOkAt: at(0), url: "https://v19.test/control/watch", at: at(1500) });
    expect(late.subject).toBe("Late: Reports in Production · Nightly <export> did not check in");
    expect(late.text).toContain("runs every day and gets 30 min of grace");
    expect(late.html).toContain("Nightly &lt;export&gt;");
    expect(late.webhook).toMatchObject({ type: "watch.heartbeat", state: "down", reason: "late", lastOkAt: at(0).toISOString() });
    expect(renderHeartbeatAlert({ id: "h1", state: "down", reason: "failed", service: "R", environment: "P", heartbeat: "J", everyMinutes: 60, graceMinutes: 5, lastOkAt: null, url: "u", at: at(1) }).text).toContain("No good ping yet.");
  });

  it("builds the address and recognises tokens", () => {
    expect(pingUrl("https://v19.test", "hb_abc")).toBe("https://v19.test/api/watch/heartbeat/hb_abc");
    expect(TOKEN_RE.test("hb_" + "A".repeat(32))).toBe(true);
    expect(TOKEN_RE.test("hb_short")).toBe(false);
    expect(TOKEN_RE.test("../" + "a".repeat(40))).toBe(false);
  });
});
