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

import { AUDIT_STREAM_KIND_INFO, AUDIT_STREAM_KINDS, buildSyslogBatch, cefRecord, elasticBulkAccepted, resolveSyslogUrl, syslogCheckUrl } from "../auditStream";

it("resolves Elastic bulk URLs and refuses anything but one index on https", () => {
  expect(resolveStreamUrl("elastic", "https://es.acme.com", null)).toBe("https://es.acme.com/logs-v19.audit-default/_bulk");
  expect(resolveStreamUrl("elastic", "https://es.acme.com:9243/security-audit", null)).toBe("https://es.acme.com:9243/security-audit/_bulk");
  expect(resolveStreamUrl("elastic", "https://es.acme.com/security-audit/_bulk", null)).toBe("https://es.acme.com/security-audit/_bulk");
  expect(resolveStreamUrl("elastic", "http://es.acme.com", null)).toBeNull();
  expect(resolveStreamUrl("elastic", "https://es.acme.com/a/b", null)).toBeNull();
  expect(resolveStreamUrl("elastic", "https://es.acme.com/Upper", null)).toBeNull();
  expect(resolveStreamUrl("elastic", "https://user:pw@es.acme.com", null)).toBeNull();
});

it("writes Elastic documents with create + event id, so a retry can't duplicate an event", () => {
  const e = buildStreamRequest({ kind: "elastic", url: "u", token: "aWQ6a2V5", workspaceId: "o1", rows: [row] });
  expect(e.headers.Authorization).toBe("ApiKey aWQ6a2V5");
  const [action, doc] = e.body.trim().split("\n").map((l) => JSON.parse(l));
  expect(action).toEqual({ create: { _id: "e1" } });
  expect(doc).toMatchObject({ "@timestamp": "2026-12-01T10:00:00.000Z", event: { action: "release.gate_refused", outcome: "failure", dataset: "v19.audit" }, user: { id: "u1" }, v19: { workspace: "o1", id: "e1" } });
  expect(elasticBulkAccepted(JSON.stringify({ errors: false, items: [] }))).toEqual({ ok: true });
  expect(elasticBulkAccepted(JSON.stringify({ errors: true, items: [{ create: { status: 409 } }, { create: { status: 201 } }] }))).toEqual({ ok: true });
  expect(elasticBulkAccepted(JSON.stringify({ errors: true, items: [{ create: { status: 400, error: { type: "mapper_parsing_exception" } } }] }))).toEqual({ ok: false, error: "elastic_item_400_mapper_parsing_exception" });
  expect(elasticBulkAccepted("<html>")).toEqual({ ok: false, error: "elastic_response_unreadable" });
});

it("formats syslog as RFC 5424 with octet counting and an escaped CEF payload", () => {
  expect(resolveSyslogUrl("tls://siem.acme.com")).toBe("tls://siem.acme.com:6514");
  expect(resolveSyslogUrl("tls://siem.acme.com:1514")).toBe("tls://siem.acme.com:1514");
  expect(resolveSyslogUrl("udp://siem.acme.com:514")).toBeNull();
  expect(resolveSyslogUrl("tcp://siem.acme.com:514")).toBeNull();
  expect(resolveSyslogUrl("tls://siem.acme.com:6514/path")).toBeNull();
  expect(syslogCheckUrl("tls://siem.acme.com:6514")).toBe("https://siem.acme.com:6514/");
  const cef = cefRecord("o1", { ...row, action: "a|b", entityRef: "k=v\\x", errorCode: null });
  expect(cef).toBe("CEF:0|Vision XIX Labs|V19|1|a\\|b|a\\|b blocked|7|rt=1796119200000 act=a|b outcome=blocked externalId=e1 suid=u1 cs1Label=workspace cs1=o1 cs2Label=entity cs2=k\\=v\\\\x cs4Label=actorKind cs4=user cs5Label=source cs5=live");
  const batch = buildSyslogBatch("o1", [row, { ...row, id: "e2", outcome: "success" }]);
  const first = batch.match(/^(\d+) /)!;
  const len = Number(first[1]);
  const msg = batch.slice(first[0].length, first[0].length + len);
  expect(msg.startsWith("<108>1 2026-12-01T10:00:00.000Z v19 v19-audit - release.gate_refused - CEF:0|")).toBe(true);
  expect(batch.slice(first[0].length + len)).toMatch(/^\d+ <109>1 /);
});

it("labels every destination honestly: only the generic HTTPS endpoint is not a preview", () => {
  for (const k of AUDIT_STREAM_KINDS) expect(AUDIT_STREAM_KIND_INFO[k].label).toBeTruthy();
  expect(AUDIT_STREAM_KINDS.filter((k) => AUDIT_STREAM_KIND_INFO[k].status === "standard")).toEqual(["http"]);
  for (const k of AUDIT_STREAM_KINDS.filter((k) => !["http", "s3", "azure_blob", "gcs"].includes(k))) expect(AUDIT_STREAM_KIND_INFO[k].note).toMatch(/Not yet checked against a live/);
});
