import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PublicStatusReport } from "@/lib/status/publicStatusBuilder";
import { STATUSPAGE_STATUS_PATH, STATUSPAGE_SUMMARY_PATH, statuspageStatus, statuspageSummary } from "@/lib/status/statuspageFormat";

const SITE = "https://visionxixlabs.com";
const at = (s: string) => new Date(s);

function report(overrides: Partial<Record<string, PublicStatusReport["components"][number]["verdict"]>> = {}, overall: PublicStatusReport["overall"] = "operational"): PublicStatusReport {
  const base = [
    { id: "billing_plane", label: "Billing", detail: "ok" },
    { id: "outbound_channel", label: "Email delivery", detail: "ok" },
    { id: "autonomy_loop", label: "Autonomy loop", detail: "activity", informational: true },
  ];
  return {
    generatedAt: "2026-12-05T12:00:00.000Z",
    overall,
    components: base.map((c) => ({ ...c, verdict: overrides[c.id] ?? "operational" })),
  };
}

const none = { incidents: [], maintenances: [], siteUrl: SITE };

describe("Statuspage v2 format", () => {
  it("reports all operational with no incidents as indicator none", () => {
    const s = statuspageSummary({ report: report(), ...none });
    expect(s.status).toEqual({ indicator: "none", description: "All systems operational" });
    expect(s.page.url).toBe(`${SITE}/status`);
    expect(s.components.map((c) => c.id)).toEqual(["billing_plane", "outbound_channel"]);
    expect(s.components.every((c) => c.status === "operational")).toBe(true);
    expect(statuspageStatus(s)).toEqual({ page: s.page, status: s.status });
  });

  it("never reports an unchecked component or unknown overall as operational", () => {
    const s = statuspageSummary({ report: report({ billing_plane: "unknown" }, "unknown"), ...none });
    const billing = s.components.find((c) => c.id === "billing_plane")!;
    expect(billing.status).toBe("degraded_performance");
    expect(billing.description).toMatch(/^Could not be checked/);
    expect(s.status.indicator).toBe("minor");
    expect(s.status.description).toMatch(/Status unknown/);
  });

  it("maps outages and degradation", () => {
    expect(statuspageSummary({ report: report({ billing_plane: "down" }, "down"), ...none }).components[0].status).toBe("major_outage");
    expect(statuspageSummary({ report: report({ billing_plane: "down" }, "down"), ...none }).status.indicator).toBe("major");
    expect(statuspageSummary({ report: report({ outbound_channel: "degraded" }, "degraded"), ...none }).components[1].status).toBe("degraded_performance");
  });

  it("lists only unresolved incidents, newest update first, with links and affected components", () => {
    const s = statuspageSummary({
      report: report(),
      siteUrl: SITE,
      maintenances: [],
      incidents: [
        { id: "inc1", title: "Emails delayed", impact: "major", status: "monitoring", components: ["outbound_channel", "nope"], startedAt: at("2026-12-05T10:00:00Z"), resolvedAt: null, updates: [
          { id: "u1", status: "investigating", body: "Looking", createdAt: at("2026-12-05T10:00:00Z") },
          { id: "u2", status: "monitoring", body: "Fix out", createdAt: at("2026-12-05T11:00:00Z") },
        ] },
        { id: "inc0", title: "Old", impact: "minor", status: "resolved", components: [], startedAt: at("2026-12-01T10:00:00Z"), resolvedAt: at("2026-12-01T11:00:00Z"), updates: [] },
      ],
    });
    expect(s.incidents).toHaveLength(1);
    const inc = s.incidents[0];
    expect(inc.shortlink).toBe(`${SITE}/status/incidents/inc1`);
    expect(inc.incident_updates.map((u) => u.id)).toEqual(["u2", "u1"]);
    expect(inc.updated_at).toBe("2026-12-05T11:00:00.000Z");
    expect(inc.monitoring_at).toBe("2026-12-05T11:00:00.000Z");
    expect(inc.components.map((c) => c.id)).toEqual(["outbound_channel"]);
    expect(s.status.indicator).toBe("major");
  });

  it("marks a critical incident critical and running maintenance as under maintenance", () => {
    const critical = statuspageSummary({ report: report(), siteUrl: SITE, maintenances: [], incidents: [{ id: "c", title: "Down", impact: "critical", status: "investigating", components: [], startedAt: at("2026-12-05T10:00:00Z"), resolvedAt: null, updates: [] }] });
    expect(critical.status.indicator).toBe("critical");

    const m = statuspageSummary({
      report: report(),
      siteUrl: SITE,
      incidents: [],
      maintenances: [
        { id: "m1", title: "Billing upgrade", body: "30 minutes", status: "in_progress", components: ["billing_plane"], scheduledFor: at("2026-12-05T11:30:00Z"), scheduledUntil: at("2026-12-05T12:30:00Z"), startedAt: at("2026-12-05T11:30:00Z") },
        { id: "m2", title: "Later", body: "", status: "scheduled", components: [], scheduledFor: at("2026-12-06T11:30:00Z"), scheduledUntil: at("2026-12-06T12:00:00Z") },
        { id: "m3", title: "Done", body: "", status: "completed", components: [], scheduledFor: at("2026-12-04T11:30:00Z"), scheduledUntil: at("2026-12-04T12:00:00Z") },
      ],
    });
    expect(m.components.find((c) => c.id === "billing_plane")!.status).toBe("under_maintenance");
    expect(m.scheduled_maintenances.map((x) => x.id)).toEqual(["m1", "m2"]);
    expect(m.scheduled_maintenances[0].shortlink).toBe(`${SITE}/status/maintenance/m1`);
    expect(m.status.indicator).toBe("maintenance");
  });

  it("serves both paths as routes and links them from /status", () => {
    for (const p of [STATUSPAGE_SUMMARY_PATH, STATUSPAGE_STATUS_PATH]) {
      expect(fs.existsSync(path.join(process.cwd(), "app", p, "route.ts")), p).toBe(true);
    }
    expect(fs.readFileSync(path.join(process.cwd(), "app/status/page.tsx"), "utf8")).toContain(STATUSPAGE_SUMMARY_PATH);
  });
});
