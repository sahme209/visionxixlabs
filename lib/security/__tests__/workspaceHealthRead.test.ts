import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ trail: vi.fn(), input: vi.fn() }));
vi.mock("@/lib/audit/auditTrailHealthFacts", () => ({ readAuditTrailHealthFacts: m.trail }));
vi.mock("@/lib/audit/auditTrailHealth", () => ({ auditTrailHealth: () => ({ tone: "bad", headline: "Sealing stopped", needs: [{ tone: "bad" }] }) }));
vi.mock("../workspaceHealthFacts", () => ({ readWorkspaceHealthInput: m.input }));

import { readWorkspaceHealth } from "../workspaceHealthRead";

const ok = { tone: "ok" as const, headline: "Fine", needs: [] };
beforeEach(() => {
  m.trail.mockReset();
  m.input.mockReset();
  m.input.mockImplementation(async (_org: string, audit_trail: unknown) => ({
    sign_in: ok, privileged_access: ok, custom_roles: ok, approvers: ok, audit_trail, webhooks: ok, api_keys: ok, desktop_sessions: ok, left_behind: ok,
    security_alerts: { total: 0, high: 0 },
  }));
});

describe("readWorkspaceHealth", () => {
  it("reads the audit trail itself and makes every link a full cockpit path", async () => {
    m.trail.mockResolvedValue({});
    const s = await readWorkspaceHealth("org1");
    expect(s.lines[0]).toMatchObject({ id: "audit_trail", tone: "bad", href: "/control/audit-security#audit-trail-health" });
    expect(s.lines.find((l) => l.id === "desktop_sessions")!.href).toBe("/control/audit-security#organization-sessions-heading");
    expect(s.lines.find((l) => l.id === "webhooks")!.href).toBe("/control/webhooks");
    expect(s.lines.every((l) => l.href.startsWith("/control/"))).toBe(true);
  });

  it("calls an unreadable audit trail not known, never clear", async () => {
    m.trail.mockRejectedValue(new Error("db down"));
    const s = await readWorkspaceHealth("org1");
    expect(s.lines.find((l) => l.id === "audit_trail")).toMatchObject({ tone: "unknown", headline: "Not known right now" });
    expect(s.tone).toBe("unknown");
  });
});
