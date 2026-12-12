import { describe, expect, it } from "vitest";
import { certDaysLeft, jsonValueAt, judgeRules, needsBody, NO_RULES, rulesSummary, validateCheckRules } from "../watchCheckRules";

const now = new Date("2026-12-12T10:00:00Z");

describe("validateCheckRules", () => {
  it("accepts nothing set, and keeps saved headers when none are sent", () => {
    expect(validateCheckRules({}, "GET", 5000)).toEqual({ ok: true, value: NO_RULES, headers: undefined });
    expect(validateCheckRules({ headers: [] }, "GET", 5000)).toMatchObject({ ok: true, headers: [] });
  });

  it("takes every rule with its bounds", () => {
    const r = validateCheckRules({ headers: [{ name: "Authorization", value: " Bearer abc " }], maxLatencyMs: "800", mustNotContain: "maintenance", jsonPath: "checks.db.status", jsonExpect: "ok", certMinDays: 14 }, "GET", 5000);
    expect(r).toEqual({ ok: true, headers: [{ name: "Authorization", value: "Bearer abc" }], value: { maxLatencyMs: 800, mustNotContain: "maintenance", jsonPath: "checks.db.status", jsonExpect: "ok", certMinDays: 14 } });
  });

  it("refuses headers that change the connection, repeat, carry line breaks or are too many", () => {
    for (const headers of [[{ name: "Host", value: "x" }], [{ name: "X-A", value: "1" }, { name: "x-a", value: "2" }], [{ name: "X-A", value: "a\r\nX-B: b" }], [{ name: "Bad Name", value: "1" }], [{ name: "X-A", value: " " }], Array.from({ length: 6 }, (_, i) => ({ name: `X-${i}`, value: "1" })), "nope"]) {
      expect(validateCheckRules({ headers }, "GET", 5000)).toEqual({ ok: false, error: "headers_invalid" });
    }
  });

  it("refuses limits out of range, body rules on HEAD and a half-filled JSON rule", () => {
    expect(validateCheckRules({ maxLatencyMs: 50 }, "GET", 5000)).toEqual({ ok: false, error: "max_latency_invalid" });
    expect(validateCheckRules({ maxLatencyMs: 5000 }, "GET", 5000)).toEqual({ ok: false, error: "max_latency_invalid" });
    expect(validateCheckRules({ mustNotContain: "x" }, "HEAD", 5000)).toEqual({ ok: false, error: "must_not_contain_invalid" });
    expect(validateCheckRules({ jsonPath: "status" }, "GET", 5000)).toEqual({ ok: false, error: "json_invalid" });
    expect(validateCheckRules({ jsonExpect: "ok" }, "GET", 5000)).toEqual({ ok: false, error: "json_invalid" });
    expect(validateCheckRules({ jsonPath: "a..b", jsonExpect: "ok" }, "GET", 5000)).toEqual({ ok: false, error: "json_invalid" });
    expect(validateCheckRules({ jsonPath: "status", jsonExpect: "ok" }, "HEAD", 5000)).toEqual({ ok: false, error: "json_invalid" });
    expect(validateCheckRules({ certMinDays: 0 }, "GET", 5000)).toEqual({ ok: false, error: "cert_days_invalid" });
    expect(validateCheckRules({ certMinDays: 91 }, "GET", 5000)).toEqual({ ok: false, error: "cert_days_invalid" });
    expect(validateCheckRules({ certMinDays: 14 }, "HEAD", 5000)).toMatchObject({ ok: true });
  });
});

describe("jsonValueAt", () => {
  const body = JSON.stringify({ status: "ok", checks: { db: { up: true, ms: 12 } }, items: [{ id: "a" }], none: null });
  it("reads strings, numbers, booleans, null, arrays by index and objects as JSON", () => {
    expect(jsonValueAt(body, "status")).toEqual({ found: true, text: "ok" });
    expect(jsonValueAt(body, "checks.db.up")).toEqual({ found: true, text: "true" });
    expect(jsonValueAt(body, "checks.db.ms")).toEqual({ found: true, text: "12" });
    expect(jsonValueAt(body, "items.0.id")).toEqual({ found: true, text: "a" });
    expect(jsonValueAt(body, "none")).toEqual({ found: true, text: "null" });
    expect(jsonValueAt(body, "checks.db")).toEqual({ found: true, text: '{"up":true,"ms":12}' });
  });
  it("says when the body isn't JSON or the path isn't there", () => {
    expect(jsonValueAt("<html>", "status")).toEqual({ found: false, why: "not_json" });
    expect(jsonValueAt(null, "status")).toEqual({ found: false, why: "not_json" });
    expect(jsonValueAt(body, "checks.cache.up")).toEqual({ found: false, why: "missing" });
    expect(jsonValueAt(body, "status.length")).toEqual({ found: false, why: "missing" });
    expect(jsonValueAt(body, "__proto__")).toEqual({ found: false, why: "missing" });
  });
});

describe("judgeRules", () => {
  const rules = { maxLatencyMs: 800, mustNotContain: "maintenance", jsonPath: "status", jsonExpect: "ok", certMinDays: 14 };
  const good = { latencyMs: 300, body: '{"status":"ok"}', certValidTo: new Date("2027-03-01T00:00:00Z") };
  it("passes when every rule holds", () => { expect(judgeRules(rules, good, now)).toBeNull(); });
  it("names the rule that failed", () => {
    expect(judgeRules(rules, { ...good, certValidTo: new Date("2026-12-20T00:00:00Z") }, now)).toBe("certificate_expiring");
    expect(judgeRules(rules, { ...good, body: '{"status":"ok","note":"maintenance"}' }, now)).toBe("forbidden_text");
    expect(judgeRules(rules, { ...good, body: '{"status":"degraded"}' }, now)).toBe("json_mismatch");
    expect(judgeRules(rules, { ...good, body: "not json" }, now)).toBe("json_mismatch");
    expect(judgeRules(rules, { ...good, latencyMs: 801 }, now)).toBe("too_slow");
  });
  it("never fails on a certificate it could not read", () => {
    expect(judgeRules(rules, { ...good, certValidTo: null }, now)).toBeNull();
  });
  it("does nothing without rules", () => { expect(judgeRules(NO_RULES, { latencyMs: 99999, body: null }, now)).toBeNull(); });
});

describe("helpers", () => {
  it("reads the body only when a rule needs it", () => {
    expect(needsBody({ mustContain: null }, NO_RULES)).toBe(false);
    expect(needsBody({ mustContain: null }, { ...NO_RULES, maxLatencyMs: 500, certMinDays: 7 })).toBe(false);
    expect(needsBody({ mustContain: null }, { ...NO_RULES, jsonPath: "a", jsonExpect: "b" })).toBe(true);
    expect(needsBody({ mustContain: null }, { ...NO_RULES, mustNotContain: "x" })).toBe(true);
  });
  it("counts whole days left on a certificate", () => {
    expect(certDaysLeft(new Date("2026-12-26T10:00:00Z"), now)).toBe(14);
    expect(certDaysLeft(new Date("2026-12-11T10:00:00Z"), now)).toBe(-1);
    expect(certDaysLeft(null, now)).toBeNull();
  });
  it("sums the rules up in one line, naming headers but never their values", () => {
    expect(rulesSummary(NO_RULES, [])).toBeNull();
    expect(rulesSummary({ maxLatencyMs: 800, mustNotContain: "maintenance", jsonPath: "status", jsonExpect: "ok", certMinDays: 14 }, ["Authorization"]))
      .toBe('sends Authorization · answers within 800 ms · never contains "maintenance" · status is ok · certificate has 14+ days left');
  });
});
