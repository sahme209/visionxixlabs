import { expect, it } from "vitest";
import { buildStreamRequest, classifyStreamFailure, datadogIntakeUrl, resolveStreamUrl, streamBackoffMs, streamDue } from "../auditStream";

const row = { id: "e1", occurredAt: new Date("2026-12-01T10:00:00.000Z"), action: "release.gate_refused", outcome: "blocked", actorKind: "user", actorUserId: "u1", entityRef: "release:r1", correlationId: null, source: "live", errorCode: null };

it("resolves destination URLs per kind and refuses an unexpected Splunk path", () => {
  expect(resolveStreamUrl("datadog", null, "datadoghq.eu")).toBe("https://http-intake.logs.datadoghq.eu/api/v2/logs");
  expect(datadogIntakeUrl("us5.datadoghq.com")).toContain("us5");
  expect(resolveStreamUrl("splunk_hec", "https://splunk.acme.com:8088", null)).toBe("https://splunk.acme.com:8088/services/collector/event");
  expect(resolveStreamUrl("splunk_hec", "https://splunk.acme.com:8088/services/collector/", null)).toBe("https://splunk.acme.com:8088/services/collector/event");
  expect(resolveStreamUrl("splunk_hec", "https://splunk.acme.com/other", null)).toBeNull();
  expect(resolveStreamUrl("http", "https://siem.acme.com/in", null)).toBe("https://siem.acme.com/in");
  expect(resolveStreamUrl("datadog", null, null)).toBeNull();
});

it("formats each destination with its own auth header and no detail payloads", () => {
  const s = buildStreamRequest({ kind: "splunk_hec", url: "u", token: "hec", workspaceId: "o1", rows: [row, { ...row, id: "e2" }] });
  expect(s.headers.Authorization).toBe("Splunk hec");
  const lines = s.body.split("\n").map((l) => JSON.parse(l));
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatchObject({ time: 1796119200, sourcetype: "v19:audit", event: { id: "e1", action: "release.gate_refused" } });
  const d = buildStreamRequest({ kind: "datadog", url: "u", token: "dd", workspaceId: "o1", rows: [row] });
  expect(d.headers["DD-API-KEY"]).toBe("dd");
  expect(JSON.parse(d.body)[0]).toMatchObject({ ddsource: "v19", ddtags: "workspace:o1,outcome:blocked" });
  const h = buildStreamRequest({ kind: "http", url: "u", token: null, workspaceId: "o1", rows: [row] });
  expect(h.headers.Authorization).toBeUndefined();
  expect(JSON.parse(h.body.trim())).toMatchObject({ workspace: "o1", id: "e1" });
});

it("backs off exponentially to an hour and classifies failures", () => {
  expect(streamBackoffMs(0)).toBe(0);
  expect(streamBackoffMs(1)).toBe(60_000);
  expect(streamBackoffMs(3)).toBe(240_000);
  expect(streamBackoffMs(20)).toBe(3_600_000);
  const now = new Date("2026-12-01T10:10:00Z");
  expect(streamDue({ consecutiveFailures: 3, lastAttemptAt: new Date("2026-12-01T10:08:00Z") }, now)).toBe(false);
  expect(streamDue({ consecutiveFailures: 3, lastAttemptAt: new Date("2026-12-01T10:05:00Z") }, now)).toBe(true);
  expect(classifyStreamFailure({ status: 403, timedOut: false, networkError: false })).toBe("http_403");
  expect(classifyStreamFailure({ status: 302, timedOut: false, networkError: false })).toBe("redirect_refused");
  expect(classifyStreamFailure({ status: null, timedOut: true, networkError: true })).toBe("timeout");
});
