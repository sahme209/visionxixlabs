import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  componentsInMaintenance, maintenanceEmail, newMaintenanceSchema, planMaintenance, readNotices, reminderRedundant, windowProblem,
  type MaintenanceRow,
} from "../maintenance";
import { STATUS_COMPONENTS } from "../statusComponents";
import { planIncidentActions } from "../incidentAutopilot";

const now = new Date("2026-12-05T12:00:00Z");
const at = (min: number) => new Date(now.getTime() + min * 60_000);
const row = (over: Partial<MaintenanceRow>): MaintenanceRow => ({ id: "m1", title: "DB upgrade", status: "scheduled", components: ["billing_plane"], scheduledFor: at(120), scheduledUntil: at(180), notices: ["scheduled"], ...over });

describe("maintenance (pure)", () => {
  it("accepts only real component ids and drops duplicates", () => {
    const ok = newMaintenanceSchema.safeParse({ title: "DB upgrade", body: "Short write pause.", components: ["billing_plane", "billing_plane"], scheduledFor: at(60).toISOString(), scheduledUntil: at(120).toISOString() });
    expect(ok.success && ok.data.components).toEqual(["billing_plane"]);
    expect(newMaintenanceSchema.safeParse({ title: "DB upgrade", body: "x".repeat(5), components: ["made_up"], scheduledFor: at(60).toISOString(), scheduledUntil: at(120).toISOString() }).success).toBe(false);
    expect(newMaintenanceSchema.safeParse({ title: "DB upgrade", body: "x".repeat(5), scheduledFor: "tomorrow", scheduledUntil: at(120).toISOString() }).success).toBe(false);
  });

  it("refuses windows in the past, inverted, over 24 hours or more than 90 days out", () => {
    expect(windowProblem({ scheduledFor: at(-30), scheduledUntil: at(30) }, now)).toBe("starts_in_past");
    expect(windowProblem({ scheduledFor: at(60), scheduledUntil: at(60) }, now)).toBe("ends_before_start");
    expect(windowProblem({ scheduledFor: at(60), scheduledUntil: at(60 + 25 * 60) }, now)).toBe("too_long");
    expect(windowProblem({ scheduledFor: at(91 * 24 * 60), scheduledUntil: at(91 * 24 * 60 + 60) }, now)).toBe("too_far_ahead");
    expect(windowProblem({ scheduledFor: at(-2), scheduledUntil: at(60) }, now)).toBeNull();
  });

  it("reminds once inside the last hour, then starts and completes on time", () => {
    expect(planMaintenance([row({})], now)).toEqual([]);
    expect(planMaintenance([row({ scheduledFor: at(45), scheduledUntil: at(90) })], now)).toEqual([{ kind: "notify", id: "m1", notice: "reminder" }]);
    expect(planMaintenance([row({ scheduledFor: at(45), notices: ["scheduled", "reminder"] })], now)).toEqual([]);
    expect(planMaintenance([row({ scheduledFor: at(-1), scheduledUntil: at(60) })], now)).toEqual([{ kind: "start", id: "m1" }]);
    expect(planMaintenance([row({ status: "in_progress", scheduledFor: at(-60), scheduledUntil: at(-1) })], now)).toEqual([{ kind: "complete", id: "m1" }]);
    expect(planMaintenance([row({ status: "in_progress", scheduledFor: at(-60), scheduledUntil: at(10) })], now)).toEqual([]);
  });

  it("catches up a missed window in order and sends no late reminder", () => {
    expect(planMaintenance([row({ scheduledFor: at(-90), scheduledUntil: at(-30) })], now)).toEqual([{ kind: "start", id: "m1" }, { kind: "complete", id: "m1" }]);
  });

  it("ignores completed and cancelled windows", () => {
    expect(planMaintenance([row({ status: "completed", scheduledFor: at(-1) }), row({ id: "m2", status: "cancelled", scheduledFor: at(-1) })], now)).toEqual([]);
  });

  it("treats an announcement inside the last hour as the reminder", () => {
    expect(reminderRedundant(now, at(30))).toBe(true);
    expect(reminderRedundant(now, at(120))).toBe(false);
  });

  it("reads stored notices defensively", () => {
    expect(readNotices(["scheduled", "bogus", "scheduled", 3])).toEqual(["scheduled"]);
    expect(readNotices(null)).toEqual([]);
  });

  it("knows which components are inside a window right now", () => {
    const rows = [row({ status: "in_progress", scheduledFor: at(-10), scheduledUntil: at(10), components: ["billing_plane"] }), row({ id: "m2", scheduledFor: at(5), components: ["ai_provider"] }), row({ id: "m3", status: "cancelled", scheduledFor: at(-10), scheduledUntil: at(10), components: ["cron_self_heal"] })];
    expect([...componentsInMaintenance(rows, now)]).toEqual(["billing_plane"]);
  });

  it("writes maintenance emails with the window, details link and one-click unsubscribe", () => {
    const m = { id: "m1", title: "Database upgrade", body: "Writes pause for up to 5 minutes.", scheduledFor: at(120), scheduledUntil: at(180), componentLabels: ["Billing"] };
    const scheduled = maintenanceEmail({ notice: "scheduled", maintenance: m, siteUrl: "https://visionxixlabs.com", unsubscribeUrl: "https://visionxixlabs.com/u" });
    expect(scheduled.subject).toBe("[V19 status] Scheduled maintenance: Database upgrade");
    expect(scheduled.text).toContain("Window: 2026-12-05 14:00 UTC to 2026-12-05 15:00 UTC.");
    expect(scheduled.text).toContain("Affects: Billing.");
    expect(scheduled.text).toContain("Writes pause for up to 5 minutes.");
    expect(scheduled.text).toContain("https://visionxixlabs.com/status/maintenance/m1");
    expect(scheduled.text).toContain("https://visionxixlabs.com/u");
    const done = maintenanceEmail({ notice: "completed", maintenance: m, siteUrl: "https://visionxixlabs.com", unsubscribeUrl: "u" });
    expect(done.subject).toBe("[V19 status] Maintenance complete: Database upgrade");
    expect(done.text).not.toContain("Writes pause");
    for (const n of ["scheduled", "reminder", "started", "completed", "cancelled"] as const) {
      expect(maintenanceEmail({ notice: n, maintenance: m, siteUrl: "s", unsubscribeUrl: "u" }).text).not.toMatch(/uptime|SLA|guarantee/i);
    }
  });

  it("keeps the component catalog in step with the public status builder", () => {
    const src = readFileSync("lib/status/publicStatusBuilder.ts", "utf8");
    // The builder takes every label from the catalog, so each id it reports has exactly one name.
    const pairs = [...src.matchAll(/id: "([a-z_]+)",\s*label: ([^,\n]+)/g)].map((m) => [m[1], m[2].trim()]);
    expect(new Set(pairs.map(([id]) => id))).toEqual(new Set(Object.keys(STATUS_COMPONENTS)));
    for (const [id, label] of pairs) expect(label).toBe(`STATUS_COMPONENTS.${id}`);
  });

  it("opens no automatic incident for a component inside a maintenance window", () => {
    const current = [{ id: "billing_plane", label: "Billing", verdict: "down" as const, detail: "Store unreachable." }];
    const previous = new Map([["billing_plane", "down" as const]]);
    expect(planIncidentActions({ current, previous, open: [] }).map((a) => a.kind)).toEqual(["open"]);
    expect(planIncidentActions({ current, previous, open: [], maintenance: new Set(["billing_plane"]) })).toEqual([]);
  });
});
