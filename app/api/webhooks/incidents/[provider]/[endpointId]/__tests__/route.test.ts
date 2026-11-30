import { createHmac } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), mark: vi.fn(async () => undefined), freeze: vi.fn(async () => []), store: vi.fn(async () => 1) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/incidents/workspaceIncidentWebhook", () => ({ isIncidentWebhookProvider: (p: string) => p === "pagerduty" || p === "opsgenie", resolveIncidentWebhook: m.resolve, markIncidentWebhookReceived: m.mark }));
vi.mock("@/lib/releaseops/incidentAutoFreezeStore", () => ({ applyIncidentAutoFreeze: m.freeze }));
vi.mock("@/lib/observations/inboundObservationStore", async (orig) => ({ ...(await orig<object>()), storeInboundObservations: m.store }));

const secret = "pd-signing-secret-0123456789";
const body = JSON.stringify({ event: { event_type: "incident.triggered", data: { id: "Q1", title: "API down", urgency: "high", priority: { summary: "P1" }, status: "triggered" } } });
const sign = (s: string) => `v1=${createHmac("sha256", s).update(body).digest("hex")}`;
const call = async (endpointId: string, signature: string) => {
  const { POST } = await import("../route");
  return POST(new NextRequest(`https://visionxixlabs.com/api/webhooks/incidents/pagerduty/${endpointId}`, { method: "POST", body, headers: { "x-pagerduty-signature": signature } }), { params: Promise.resolve({ provider: "pagerduty", endpointId }) });
};
beforeEach(() => { vi.clearAllMocks(); m.resolve.mockResolvedValue({ organizationId: "org_acme", secret }); });

it("accepts a delivery signed with the endpoint's secret and runs that workspace's auto-freeze", async () => {
  const res = await call("iwh_abcdefghijklmnopqrstuvwxyz", sign(secret));
  expect(res.status).toBeLessThan(300);
  expect(m.store).toHaveBeenCalledWith("org_acme", "incident", "pagerduty", body, expect.any(Array));
  expect(m.mark).toHaveBeenCalled();
});

it("refuses a wrong signature or an unknown endpoint with the same 401", async () => {
  expect((await call("iwh_abcdefghijklmnopqrstuvwxyz", sign("other-secret-value-xyz"))).status).toBe(401);
  m.resolve.mockResolvedValue(null);
  expect((await call("iwh_unknownunknownunknown00", sign(secret))).status).toBe(401);
  expect(m.freeze).not.toHaveBeenCalled();
});
