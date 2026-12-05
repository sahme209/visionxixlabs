import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PublicStatusReport } from "@/lib/status/publicStatusBuilder";
import {
  STATUSPAGE_ACTIVE_PATH,
  STATUSPAGE_COMPONENTS_PATH,
  STATUSPAGE_INCIDENTS_PATH,
  STATUSPAGE_LIST_LIMIT,
  STATUSPAGE_MAINTENANCES_PATH,
  STATUSPAGE_PATHS,
  STATUSPAGE_STATUS_PATH,
  STATUSPAGE_SUMMARY_PATH,
  STATUSPAGE_UNRESOLVED_PATH,
  STATUSPAGE_UPCOMING_PATH,
  statuspageEndpoints,
  statuspageStatus,
  statuspageSummary,
  type StatusIncidentInput,
} from "@/lib/status/statuspageFormat";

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

  it("serves every path as a route and lists them all on /status", () => {
    expect(new Set(STATUSPAGE_PATHS).size).toBe(8);
    for (const p of STATUSPAGE_PATHS) {
      const file = path.join(process.cwd(), "app", p, "route.ts");
      expect(fs.existsSync(file), p).toBe(true);
      expect(fs.readFileSync(file, "utf8"), p).toMatch(/force-dynamic/);
    }
    const page = fs.readFileSync(path.join(process.cwd(), "app/status/page.tsx"), "utf8");
    expect(page).toContain("STATUSPAGE_PATHS");
    expect(page).toContain("STATUSPAGE_SUMMARY_PATH");
  });

  describe("every endpoint from one load", () => {
    const inc = (id: string, startedAt: string, resolvedAt: string | null, extra: Partial<StatusIncidentInput> = {}): StatusIncidentInput => ({
      id, title: id, impact: "minor", status: resolvedAt ? "resolved" : "investigating", components: ["billing_plane"],
      startedAt: at(startedAt), resolvedAt: resolvedAt ? at(resolvedAt) : null, updates: [], ...extra,
    });
    const maint = (id: string, status: string, day: string) => ({
      id, title: id, body: "", status, components: ["billing_plane"],
      scheduledFor: at(`${day}T10:00:00Z`), scheduledUntil: at(`${day}T11:00:00Z`),
      startedAt: status === "scheduled" ? null : at(`${day}T10:00:00Z`),
      completedAt: status === "completed" ? at(`${day}T10:40:00Z`) : null,
    });
    const build = () => statuspageEndpoints({
      report: report(),
      siteUrl: SITE,
      incidents: [
        inc("open", "2026-11-01T10:00:00Z", null),
        inc("closed", "2026-12-04T10:00:00Z", "2026-12-04T12:00:00Z", { updates: [{ id: "r", status: "resolved", body: "Fixed", createdAt: at("2026-12-04T11:30:00Z") }] }),
        inc("open", "2026-11-01T10:00:00Z", null),
      ],
      maintenances: [
        maint("later", "scheduled", "2026-12-09"),
        maint("soon", "scheduled", "2026-12-07"),
        maint("now", "in_progress", "2026-12-05"),
        maint("done", "completed", "2026-12-01"),
        maint("dropped", "cancelled", "2026-12-08"),
        maint("soon", "scheduled", "2026-12-07"),
      ],
    });

    it("keeps every endpoint consistent with the summary", () => {
      const e = build();
      const summary = e[STATUSPAGE_SUMMARY_PATH];
      expect(Object.keys(e).sort()).toEqual([...STATUSPAGE_PATHS].sort());
      expect(e[STATUSPAGE_STATUS_PATH]).toEqual({ page: summary.page, status: summary.status });
      expect(e[STATUSPAGE_COMPONENTS_PATH]).toEqual({ page: summary.page, components: summary.components });
      expect(e[STATUSPAGE_UNRESOLVED_PATH]).toEqual({ page: summary.page, incidents: summary.incidents });
      expect(summary.incidents.map((i) => i.id)).toEqual(["open"]);
    });

    it("lists resolved incidents too, newest first, without duplicates", () => {
      const list = build()[STATUSPAGE_INCIDENTS_PATH].incidents;
      expect(list.map((i) => i.id)).toEqual(["closed", "open"]);
      const closed = list[0];
      expect(closed.status).toBe("resolved");
      expect(closed.resolved_at).toBe("2026-12-04T12:00:00.000Z");
      expect(closed.updated_at).toBe("2026-12-04T12:00:00.000Z");
      expect(closed.components.map((c) => c.id)).toEqual(["billing_plane"]);
      expect(list[1].resolved_at).toBeNull();
    });

    it("treats an incident with a resolved time as resolved whatever its status says", () => {
      const e = statuspageEndpoints({ report: report(), siteUrl: SITE, maintenances: [], incidents: [inc("x", "2026-12-04T10:00:00Z", "2026-12-04T11:00:00Z", { status: "monitoring" })] });
      expect(e[STATUSPAGE_SUMMARY_PATH].incidents).toHaveLength(0);
      expect(e[STATUSPAGE_INCIDENTS_PATH].incidents[0].status).toBe("resolved");
      expect(e[STATUSPAGE_SUMMARY_PATH].status.indicator).toBe("none");
    });

    it("splits maintenance into upcoming (soonest first), active and recent, and never lists cancelled work", () => {
      const e = build();
      expect(e[STATUSPAGE_UPCOMING_PATH].scheduled_maintenances.map((m) => m.id)).toEqual(["soon", "later"]);
      expect(e[STATUSPAGE_ACTIVE_PATH].scheduled_maintenances.map((m) => m.id)).toEqual(["now"]);
      const all = e[STATUSPAGE_MAINTENANCES_PATH].scheduled_maintenances;
      expect(all.map((m) => m.id)).toEqual(["later", "soon", "now", "done"]);
      expect(all.find((m) => m.id === "done")!.resolved_at).toBe("2026-12-01T10:40:00.000Z");
      expect(all.find((m) => m.id === "now")!.resolved_at).toBeNull();
      expect(JSON.stringify(e)).not.toContain("dropped");
    });

    it("caps the recent lists at 50", () => {
      const many = Array.from({ length: 60 }, (_, n) => inc(`i${n}`, new Date(Date.UTC(2026, 9, 1 + n)).toISOString(), "2026-12-01T00:00:00Z"));
      const list = statuspageEndpoints({ report: report(), siteUrl: SITE, maintenances: [], incidents: many })[STATUSPAGE_INCIDENTS_PATH].incidents;
      expect(list).toHaveLength(STATUSPAGE_LIST_LIMIT);
      expect(list[0].id).toBe("i59");
    });
  });
});
