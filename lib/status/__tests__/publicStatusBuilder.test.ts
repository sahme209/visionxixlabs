import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const evidence = vi.hoisted(() => ({ latestRationale: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  prisma: {
    autonomyDecisionRationale: { findFirst: evidence.latestRationale, count: async () => 0 },
    outboundNotificationRecord: { findMany: async () => [] },
    tenantBillingPlan: { count: async () => 0 },
  },
}));
vi.mock("@/lib/autonomy/agiSelfDiagnostic", () => ({
  runAgiSelfDiagnostic: () => ({ failCount: 0, passCount: 1, totalChecks: 1 }),
}));
vi.mock("@/lib/ai/AIProviderManager", () => ({
  getAIProviderManager: () => ({ status: () => [{ configured: true, provider: "vercel_gateway", defaultModel: "synthetic" }] }),
}));

import { buildPublicStatus, statusHeadline, type StatusComponent } from "../publicStatusBuilder";

describe("autonomy status evidence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-23T12:00:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("reports uncertainty when the rationale store has no recent decision, without dragging down the overall status", async () => {
    evidence.latestRationale.mockResolvedValue(null);
    const report = await buildPublicStatus();
    // Agent activity is informational: an idle workspace is not an outage.
    expect(report.overall).toBe("operational");
    expect(report.components.find(component => component.id === "autonomy_loop")).toMatchObject({
      verdict: "unknown",
      detail: "No agent decisions in the last 24 hours. This depends on customer activity, so it is shown for information only.",
    });
  });

  it("reports recent recorded evidence without revealing decision content or volumes", async () => {
    evidence.latestRationale.mockResolvedValue({ id: "synthetic-private-decision" });
    const report = await buildPublicStatus();
    expect(evidence.latestRationale).toHaveBeenCalledWith({
      where: { createdAt: { gte: new Date("2026-11-22T12:00:00.000Z") } },
      select: { id: true },
    });
    expect(report.components.find(component => component.id === "autonomy_loop")).toMatchObject({
      verdict: "operational",
      detail: "An agent recorded a decision in the last 24 hours.",
    });
    expect(JSON.stringify(report)).not.toContain("synthetic-private-decision");
  });

  it("keeps rationale-store outages unknown without exposing storage errors", async () => {
    evidence.latestRationale.mockRejectedValue(new Error("private storage detail"));
    const report = await buildPublicStatus();
    expect(report.components.find(component => component.id === "autonomy_loop")).toMatchObject({
      verdict: "unknown",
      detail: "The agent activity log could not be read just now.",
    });
    expect(JSON.stringify(report)).not.toContain("private storage detail");
  });
});

describe("status headline", () => {
  const ok = (id: string): StatusComponent => ({ id, label: id, verdict: "operational", detail: "" });
  it("says all systems operational only when every component on the page reads operational", () => {
    expect(statusHeadline({ overall: "operational", components: [ok("a"), ok("b")] })).toEqual({ title: "All systems operational" });
  });
  it("doesn't claim everything is fine when an informational component reads unknown", () => {
    const h = statusHeadline({ overall: "operational", components: [ok("a"), { id: "autonomy_loop", label: "Agent activity", verdict: "unknown", detail: "", informational: true }] });
    expect(h.title).toBe("Services operational");
    expect(h.title).not.toMatch(/All systems/);
    expect(h.note).toMatch(/Agent activity has no recent data/);
  });
  it("names unknown checks when the overall status can't be confirmed", () => {
    const h = statusHeadline({ overall: "unknown", components: [ok("a"), { id: "billing_plane", label: "Billing", verdict: "unknown", detail: "" }] });
    expect(h).toEqual({ title: "Status unknown", note: "1 check could not be completed, so V19 can't confirm every service is up." });
  });
  it("keeps degraded and down headlines", () => {
    expect(statusHeadline({ overall: "down", components: [] }).title).toBe("Major outage");
    expect(statusHeadline({ overall: "degraded", components: [] }).title).toBe("Partial degradation");
  });
});

describe("componentsByUrgency", () => {
  it("lists down, degraded, not checked, then operational, informational last, keeping ties in order", async () => {
    const { componentsByUrgency } = await import("../publicStatusBuilder");
    const list = [
      { id: "a", verdict: "operational" as const },
      { id: "b", verdict: "unknown" as const, informational: true },
      { id: "c", verdict: "degraded" as const },
      { id: "d", verdict: "operational" as const },
      { id: "e", verdict: "down" as const },
      { id: "f", verdict: "unknown" as const },
    ];
    expect(componentsByUrgency(list).map((c) => c.id)).toEqual(["e", "c", "f", "a", "d", "b"]);
    const calm = [{ id: "x", verdict: "operational" as const }, { id: "y", verdict: "operational" as const }];
    expect(componentsByUrgency(calm).map((c) => c.id)).toEqual(["x", "y"]);
  });
});
