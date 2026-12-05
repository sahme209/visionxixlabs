import { describe, expect, it } from "vitest";
import { incidentEventData, maintenanceEventData, workspacesToNotify } from "../statusWebhooks";
import { WEBHOOK_EVENT_CATALOG } from "@/lib/webhooks/webhookEventCatalog";

const ep = (organizationId: string, subscribedEvents: unknown, revokedAt: Date | null = null) => ({ organizationId, subscribedEvents, revokedAt });

describe("status webhooks (pure)", () => {
  it("picks each workspace with a live endpoint subscribed to the kind or to everything, once", () => {
    const rows = [
      ep("org_a", ["status.incident_updated"]),
      ep("org_a", ["*"]),
      ep("org_b", ["*"]),
      ep("org_c", ["status.maintenance_updated"]),
      ep("org_d", ["status.incident_updated"], new Date()),
      ep("org_e", "not-a-list"),
    ];
    expect(workspacesToNotify(rows, "status.incident_updated")).toEqual(["org_a", "org_b"]);
    expect(workspacesToNotify(rows, "status.maintenance_updated")).toEqual(["org_a", "org_b", "org_c"]);
    expect(workspacesToNotify(rows, "status.maintenance_updated", 2)).toEqual(["org_a", "org_b"]);
  });

  it("builds incident and maintenance payloads with the public page link", () => {
    const i = incidentEventData({
      notice: "opened",
      incident: { id: "inc 1", title: "Slow approvals", impact: "minor", status: "investigating", components: ["agi_spine"], startedAt: "2026-12-05T09:00:00.000Z" },
      update: { status: "investigating", body: "  Looking into it.  ", at: "2026-12-05T09:05:00.000Z" },
      siteUrl: "https://visionxixlabs.com",
    });
    expect(i).toMatchObject({ incidentId: "inc 1", notice: "opened", components: ["agi_spine"], update: { body: "Looking into it." }, url: "https://visionxixlabs.com/status/incidents/inc%201" });
    const m = maintenanceEventData({
      notice: "reminder",
      maintenance: { id: "m1", title: "Database upgrade", body: "Brief pauses.", components: ["billing_plane"], scheduledFor: "2026-12-06T02:00:00.000Z", scheduledUntil: "2026-12-06T03:00:00.000Z" },
      siteUrl: "https://visionxixlabs.com",
    });
    expect(m).toMatchObject({ maintenanceId: "m1", notice: "reminder", url: "https://visionxixlabs.com/status/maintenance/m1" });
    expect(JSON.stringify([i, m])).not.toMatch(/uptime|SLA|guarantee/i);
  });

  it("offers both events on the self-serve Webhooks page", () => {
    const kinds = WEBHOOK_EVENT_CATALOG.map((e) => e.kind);
    expect(kinds).toContain("status.incident_updated");
    expect(kinds).toContain("status.maintenance_updated");
  });
});
