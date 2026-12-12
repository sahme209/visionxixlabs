import { describe, expect, it } from "vitest";
import { durationWords, failureWords, muted, outageStep, renderOutage, uptimePercent, validateAlertSettings } from "../watchOutages";

describe("when a check is down", () => {
  it("opens after the chosen number of failed runs in a row, never on one blip by default", () => {
    expect(outageStep({ hasOpen: false, recentOk: [false], afterFailures: 2 })).toBe("none");
    expect(outageStep({ hasOpen: false, recentOk: [false, true, false], afterFailures: 2 })).toBe("none");
    expect(outageStep({ hasOpen: false, recentOk: [false, false, true], afterFailures: 2 })).toBe("open");
    expect(outageStep({ hasOpen: false, recentOk: [false, true], afterFailures: 1 })).toBe("open");
    expect(outageStep({ hasOpen: false, recentOk: [false, false, false, false], afterFailures: 5 })).toBe("none");
  });
  it("never opens a second outage and closes at the first good run", () => {
    expect(outageStep({ hasOpen: true, recentOk: [false, false, false], afterFailures: 2 })).toBe("none");
    expect(outageStep({ hasOpen: true, recentOk: [true, false, false], afterFailures: 2 })).toBe("resolve");
    expect(outageStep({ hasOpen: false, recentOk: [true, false, false], afterFailures: 2 })).toBe("none");
    expect(outageStep({ hasOpen: false, recentOk: [], afterFailures: 2 })).toBe("none");
  });
  it("treats a bad threshold as the default instead of alerting on everything", () => {
    expect(outageStep({ hasOpen: false, recentOk: [false], afterFailures: Number.NaN })).toBe("none");
    expect(outageStep({ hasOpen: false, recentOk: [false, false], afterFailures: 0 })).toBe("open");
  });
});

describe("words and numbers", () => {
  it("says how long in plain words", () => {
    expect(durationWords(45_000)).toBe("45 seconds");
    expect(durationWords(12 * 60_000)).toBe("12 minutes");
    expect(durationWords(60_000)).toBe("1 minute");
    expect(durationWords(185 * 60_000)).toBe("3 hours 5 minutes");
    expect(durationWords(52 * 3_600_000)).toBe("2 days 4 hours");
    expect(durationWords(-5)).toBe("0 seconds");
  });
  it("names the failure without guessing a cause", () => {
    expect(failureWords("unexpected_status", 503)).toBe("it answered with status 503");
    expect(failureWords("timeout", null)).toBe("it did not answer in time");
    expect(failureWords("something_new", null)).toBe("the check failed");
  });
  it("floors uptime so it never rounds up to 100, and says nothing without runs", () => {
    expect(uptimePercent(100_000, 1)).toBe(99.99);
    expect(uptimePercent(400, 6)).toBe(98.5);
    expect(uptimePercent(10, 0)).toBe(100);
    expect(uptimePercent(0, 0)).toBeNull();
  });
  it("knows when a mute has run out", () => {
    const now = new Date("2030-01-01T00:00:00Z");
    expect(muted(new Date("2030-01-01T00:10:00Z"), now)).toBe(true);
    expect(muted(new Date("2029-12-31T23:00:00Z"), now)).toBe(false);
    expect(muted(null, now)).toBe(false);
  });
});

describe("the alert", () => {
  const base = { id: "o1", service: "Checkout", environment: "Production", check: "Health", host: "checkout.acme.com", failure: "unexpected_status", statusCode: 503, failedRuns: 2, startedAt: new Date("2030-01-01T10:00:00Z"), resolvedAt: null, commitSha: "abcdef1234567890", url: "https://v19.test/control/watch#watch-s1", at: new Date("2030-01-01T10:05:00Z") };
  it("says what is down, why, the live commit and where it was checked from, with the host only", () => {
    const m = renderOutage({ ...base, state: "down" });
    expect(m.subject).toBe("Down: Checkout in Production · Health");
    expect(m.text).toContain("Health (checkout.acme.com) failed 2 runs in a row: it answered with status 503. Live commit abcdef1. Checked from V19's servers in one region.");
    expect(m.slack.text).toContain(":red_circle:");
    expect(m.webhook).toMatchObject({ type: "watch.alert", state: "down", failure: "unexpected_status", statusCode: 503, host: "checkout.acme.com", resolvedAt: null });
  });
  it("says it is back and how long it was down", () => {
    const m = renderOutage({ ...base, state: "recovered", resolvedAt: new Date("2030-01-01T10:25:00Z") });
    expect(m.subject).toBe("Recovered: Checkout in Production · Health is answering again");
    expect(m.text).toContain("passed again after 25 minutes down.");
    expect(m.webhook).toMatchObject({ state: "recovered", failure: null, resolvedAt: "2030-01-01T10:25:00.000Z" });
  });
  it("escapes names in the email", () => {
    expect(renderOutage({ ...base, state: "down", service: "<b>x</b>" }).html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("the alert form", () => {
  it("keeps a saved address when the field is left out and removes it when emptied", () => {
    expect(validateAlertSettings({ email: true, afterFailures: 3 })).toEqual({ ok: true, value: { email: true, slackUrl: undefined, webhookUrl: undefined, afterFailures: 3 } });
    expect(validateAlertSettings({ email: false, slackUrl: "", webhookUrl: " " })).toEqual({ ok: true, value: { email: false, slackUrl: null, webhookUrl: null, afterFailures: 2 } });
  });
  it("refuses addresses that are not Slack or not public https, and thresholds outside 1 to 5", () => {
    expect(validateAlertSettings({ slackUrl: "https://example.com/x" })).toEqual({ ok: false, error: "invalid_slack_url" });
    expect(validateAlertSettings({ webhookUrl: "http://ops.acme.com/hook" })).toEqual({ ok: false, error: "invalid_webhook_url" });
    expect(validateAlertSettings({ webhookUrl: "https://169.254.169.254/latest" })).toEqual({ ok: false, error: "invalid_webhook_url" });
    expect(validateAlertSettings({ afterFailures: 6 })).toEqual({ ok: false, error: "invalid_after_failures" });
    expect(validateAlertSettings({ afterFailures: 1.5 })).toEqual({ ok: false, error: "invalid_after_failures" });
  });
});
