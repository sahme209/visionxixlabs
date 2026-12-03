import { describe, expect, it } from "vitest";
import { AUDIT_STREAM_KINDS } from "../auditStream";
import { buildStreamBody, STREAM_FORM_KINDS, streamErrorText, streamToggleBody } from "../auditStreamForm";

describe("audit stream form", () => {
  it("offers every destination kind the API accepts", () => {
    expect([...STREAM_FORM_KINDS].sort()).toEqual([...AUDIT_STREAM_KINDS].sort());
  });
  it("builds the API body, trimming fields but never the token", () => {
    expect(buildStreamBody("elastic", " siem ", { url: " https://es.example.com/logs-v19 ", token: " key== " }, 7)).toEqual({ ok: true, body: { name: "siem", kind: "elastic", backfillDays: 7, url: "https://es.example.com/logs-v19", token: " key== " } });
    expect(buildStreamBody("syslog", "qradar", { url: "tls://siem.example.com:6514" }, 0)).toEqual({ ok: true, body: { name: "qradar", kind: "syslog", backfillDays: 0, url: "tls://siem.example.com:6514" } });
    expect(buildStreamBody("s3", "archive", { bucket: "b", region: "us-east-1", roleArn: "arn:aws:iam::1:role/r", prefix: "" }, 0)).toEqual({ ok: true, body: { name: "archive", kind: "s3", backfillDays: 0, config: { bucket: "b", region: "us-east-1", roleArn: "arn:aws:iam::1:role/r" } } });
  });
  it("names the first missing field", () => {
    expect(buildStreamBody("splunk_hec", "s", { url: "https://s.example.com" }, 0)).toEqual({ ok: false, error: "HEC token is required." });
    expect(buildStreamBody("http", " ", { url: "https://x" }, 0)).toEqual({ ok: false, error: "Give the stream a name." });
    expect(buildStreamBody("http", "h", { url: "https://x" }, 0).ok).toBe(true);
  });
  it("turns a stream on or off without resending its secret", () => {
    expect(streamToggleBody({ name: "e", kind: "elastic", url: "https://es.example.com/logs-v19.audit-default/_bulk", site: null }, false)).toEqual({ name: "e", kind: "elastic", url: "https://es.example.com/logs-v19.audit-default/_bulk", enabled: false });
    expect(streamToggleBody({ name: "d", kind: "datadog", url: "", site: "datadoghq.eu" }, true)).toEqual({ name: "d", kind: "datadog", site: "datadoghq.eu", enabled: true });
    expect(streamToggleBody({ name: "a", kind: "gcs", url: "", site: null, config: { bucket: "b" } }, true)).toEqual({ name: "a", kind: "gcs", config: { bucket: "b" }, enabled: true });
  });
  it("explains errors in plain language", () => {
    expect(streamErrorText("destination_refused")).toMatch(/private/);
    expect(streamErrorText("test_not_accepted", "timeout")).toBe("The destination did not accept the test event (timeout).");
    expect(streamErrorText("invalid_payload", "url must use tls://")).toBe("url must use tls://");
    expect(streamErrorText(undefined)).toMatch(/unavailable/);
  });
});
