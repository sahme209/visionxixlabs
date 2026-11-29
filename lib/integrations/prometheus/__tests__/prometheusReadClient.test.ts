import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { parseAlerts, parseLabelMatcher, summarizeAlerts, validatePrometheusBaseUrl } from "../prometheusReadClient";

const body = { status: "success", data: { alerts: [
  { labels: { alertname: "HighErrorRate", service: "checkout", severity: "critical" }, state: "firing" },
  { labels: { alertname: "SlowRequests", service: "checkout" }, state: "pending" },
  { labels: { alertname: "DiskFull", service: "db" }, state: "firing" },
  { labels: { service: "checkout" }, state: "firing" },
  { labels: { alertname: "Weird" }, state: "inactive" },
] } };

describe("Prometheus alerts", () => {
  it("reads firing and pending alerts, optionally for one label value", () => {
    expect(parseAlerts(body, null).map((a) => a.name)).toEqual(["HighErrorRate", "SlowRequests", "DiskFull"]);
    const checkout = parseAlerts(body, parseLabelMatcher("service=checkout"));
    expect(checkout.map((a) => a.name)).toEqual(["HighErrorRate", "SlowRequests"]);
    expect(summarizeAlerts(checkout)).toEqual({ alerting: 1, warning: 1, ok: 0, noData: 0 });
  });
  it("refuses malformed responses and label filters", () => {
    expect(() => parseAlerts({ status: "error" }, null)).toThrow("prometheus_response_invalid");
    expect(() => parseLabelMatcher("service checkout")).toThrow("prometheus_label_invalid");
    expect(parseLabelMatcher(undefined)).toBeNull();
  });
  it("accepts only public https base URLs", async () => {
    await expect(validatePrometheusBaseUrl("http://prom.example.com")).rejects.toThrow("prometheus_https_url_required");
    await expect(validatePrometheusBaseUrl("https://localhost")).rejects.toThrow("prometheus_private_host_blocked");
    await expect(validatePrometheusBaseUrl("https://10.0.0.5")).rejects.toThrow("prometheus_private_host_blocked");
    await expect(validatePrometheusBaseUrl("https://user:pw@prom.example.com")).rejects.toThrow("prometheus_https_url_required");
  });
});
