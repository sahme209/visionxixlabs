import { describe, expect, it } from "vitest";
import { crashFingerprint, scrubCrashText, scrubStack, validateCrashReport } from "../crashReport";

const now = new Date("2026-12-03T18:30:45.000Z");
const base = { kind: "window_error", message: "TypeError: x is undefined", stack: "", appVersion: "0.1.33", platform: "macos", arch: "aarch64", view: "deployments", occurredAt: "2026-12-03T18:29:59.123Z" };

describe("crash report scrubbing", () => {
  it.each([
    ["Bearer v19_live_abcdefghijklmnop1234", "v19_live"],
    ["token=ghp_" + "a".repeat(36), "ghp_"],
    ["failed for samir@example.com", "samir@example.com"],
    ["GET https://visionxixlabs.com/api/desktop/deployments?org=acme failed", "acme"],
    ["open /Users/samir/Projects/acme-payments/src/secret.ts", "samir"],
    ["C:\\Users\\Samir\\acme\\deploy.ps1 missing", "Samir"],
    ["host 10.20.30.40 refused", "10.20.30.40"],
    ["release 3f1c2e9a-1234-4abc-9def-0123456789ab blocked", "3f1c2e9a"],
    ["postgres://admin:pw@db.internal/acme", "admin:pw"],
    ['Branch "feature/acme-quarter-close-payments-fix" not found', "acme-quarter"],
    ["key AKIAABCDEFGHIJKLMNOP leaked", "AKIAABCDEFGHIJKLMNOP"],
    ["sk-ant-" + "x".repeat(30), "sk-ant-x"],
  ])("removes %s", (input, leaked) => {
    expect(scrubCrashText(input)).not.toContain(leaked);
  });

  it("keeps the app's own bundle file and line so the bug can be found", () => {
    expect(scrubStack("at render (tauri://localhost/assets/index-Bx1.js:120:44)")).toEqual(["at render (app/index-Bx1.js:120:44)"]);
  });

  it("keeps only the file name of a local path", () => {
    expect(scrubCrashText("at /Users/someone/work/repo/desktop/src/App.tsx:12")).toBe("at …/App.tsx:12");
  });

  it("is idempotent so the server can scrub again", () => {
    const once = scrubCrashText("mail a@b.co at /home/x/y/z.ts https://x.y/z");
    expect(scrubCrashText(once)).toBe(once);
  });

  it("bounds the message and the number of frames", () => {
    expect(scrubCrashText("e ".repeat(1000)).length).toBeLessThanOrEqual(400);
    expect(scrubStack(Array.from({ length: 80 }, (_, i) => `at f${i} (app/index.js:${i}:1)`).join("\n"))).toHaveLength(25);
  });
});

describe("validateCrashReport", () => {
  it("accepts a well-formed report and rounds the time to the minute", () => {
    const result = validateCrashReport(base, now);
    expect(result).toEqual({ ok: true, report: expect.objectContaining({ kind: "window_error", platform: "macos", occurredAt: "2026-12-03T18:29:00.000Z" }) });
  });

  it("drops fields that are not part of the closed shape", () => {
    const result = validateCrashReport({ ...base, email: "a@b.co", orgId: "org_1", url: "https://x" }, now);
    expect(result.ok && Object.keys(result.report).sort()).toEqual(["appVersion", "arch", "kind", "message", "occurredAt", "platform", "stack", "view"]);
  });

  it("refuses unknown kinds and malformed versions", () => {
    expect(validateCrashReport({ ...base, kind: "nope" }, now)).toEqual({ ok: false, reason: "unknown_kind" });
    expect(validateCrashReport({ ...base, appVersion: "1.0; drop" }, now)).toEqual({ ok: false, reason: "bad_version" });
    expect(validateCrashReport(null, now)).toEqual({ ok: false, reason: "not_an_object" });
  });

  it("replaces a free-form view name with unknown", () => {
    const result = validateCrashReport({ ...base, view: "https://evil/acme" }, now);
    expect(result.ok && result.report.view).toBe("unknown");
  });

  it("never dates a report in the future", () => {
    const result = validateCrashReport({ ...base, occurredAt: "2030-01-01T00:00:00Z" }, now);
    expect(result.ok && result.report.occurredAt).toBe("2026-12-03T18:30:00.000Z");
  });
});

describe("crashFingerprint", () => {
  it("groups the same crash across machines and line drift", () => {
    const a = { kind: "window_error" as const, message: "Cannot read 3 of undefined", stack: ["at f (app/index-a.js:10:2)"] };
    const b = { kind: "window_error" as const, message: "Cannot read 7 of undefined", stack: ["at f (app/index-a.js:11:9)"] };
    expect(crashFingerprint(a)).toBe(crashFingerprint(b));
    expect(crashFingerprint(a)).toMatch(/^crash_[0-9a-f]{8}$/);
  });
});
