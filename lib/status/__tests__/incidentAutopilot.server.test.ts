import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  logAudit: vi.fn(),
  notify: vi.fn(),
  activeMaintenance: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { statusIncident: { findMany: m.findMany, create: m.create, update: m.update } } }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: m.logAudit }));
vi.mock("../subscriptions.server", () => ({ notifyStatusSubscribers: m.notify }));
vi.mock("../maintenance.server", () => ({ activeMaintenance: m.activeMaintenance }));

import { runIncidentAutopilot } from "../incidentAutopilot.server";

const down = [{ id: "billing_plane", label: "Billing", verdict: "down" as const, detail: "Billing is down.", informational: false }];

describe("runIncidentAutopilot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.findMany.mockResolvedValue([]);
    m.create.mockResolvedValue({ id: "inc_1" });
    m.notify.mockResolvedValue(undefined);
    m.logAudit.mockResolvedValue(undefined);
  });

  it("opens an incident after two bad readings when no maintenance window covers it", async () => {
    m.activeMaintenance.mockResolvedValue([]);
    const actions = await runIncidentAutopilot({ current: down, previousComponents: [{ id: "billing_plane", verdict: "down" }] });
    expect(actions.map((a) => a.kind)).toEqual(["open"]);
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.notify).toHaveBeenCalledWith("inc_1", "opened");
  });

  it("opens nothing and emails nobody when the maintenance windows can't be read, and records the hold", async () => {
    m.activeMaintenance.mockRejectedValue(new Error("db down"));
    const actions = await runIncidentAutopilot({ current: down, previousComponents: [{ id: "billing_plane", verdict: "down" }] });
    expect(actions).toEqual([]);
    expect(m.create).not.toHaveBeenCalled();
    expect(m.notify).not.toHaveBeenCalled();
    expect(m.logAudit).toHaveBeenCalledWith({ action: "status_incident_auto_open_held", actor: "system", metadata: { componentIds: ["billing_plane"], reason: "maintenance_unreadable" } });
  });

  it("records no hold when nothing would have opened", async () => {
    m.activeMaintenance.mockRejectedValue(new Error("db down"));
    await runIncidentAutopilot({ current: down, previousComponents: [{ id: "billing_plane", verdict: "operational" }] });
    expect(m.logAudit).not.toHaveBeenCalled();
  });

  it("records a failed write, never emails, and still runs the other actions", async () => {
    m.activeMaintenance.mockResolvedValue([]);
    m.create.mockRejectedValue(new Error("db down"));
    const actions = await runIncidentAutopilot({ current: down, previousComponents: [{ id: "billing_plane", verdict: "down" }] });
    expect(actions.map((a) => a.kind)).toEqual(["open"]);
    expect(m.notify).not.toHaveBeenCalled();
    expect(m.logAudit).toHaveBeenCalledWith({ action: "status_incident_auto_action_failed", actor: "system", metadata: { kind: "open", step: "write", componentId: "billing_plane" } });
  });

  it("records a failed notice after the incident was opened, without retrying it", async () => {
    m.activeMaintenance.mockResolvedValue([]);
    m.notify.mockRejectedValue(new Error("email down"));
    await runIncidentAutopilot({ current: down, previousComponents: [{ id: "billing_plane", verdict: "down" }] });
    expect(m.notify).toHaveBeenCalledTimes(1);
    expect(m.logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "status_incident_auto_opened" }));
    expect(m.logAudit).toHaveBeenCalledWith({ action: "status_incident_auto_action_failed", actor: "system", metadata: { kind: "open", step: "notify", incidentId: "inc_1", componentId: "billing_plane" } });
  });

  it("still emails subscribers when only the audit record fails", async () => {
    m.activeMaintenance.mockResolvedValue([]);
    m.logAudit.mockRejectedValue(new Error("audit down"));
    await runIncidentAutopilot({ current: down, previousComponents: [{ id: "billing_plane", verdict: "down" }] });
    expect(m.notify).toHaveBeenCalledWith("inc_1", "opened");
  });
});
