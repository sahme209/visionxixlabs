import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const endpoints: Array<{ organizationId: string; subscribedEvents: unknown; revokedAt: Date | null }> = [];
vi.mock("@/lib/db", () => ({ prisma: { webhookEndpoint: { findMany: vi.fn(async () => endpoints) } } }));
const dispatched: Array<{ organizationId: string; eventKind: string; fireImmediately?: boolean; data: Record<string, unknown> }> = [];
let failOrg = "";
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({
  dispatchWebhookEvent: vi.fn(async (i: { organizationId: string; eventKind: string; fireImmediately?: boolean; data: Record<string, unknown> }) => {
    if (i.organizationId === failOrg) throw new Error("db down");
    dispatched.push(i);
    return { eventId: "evt", enqueuedCount: 1, skippedCount: 0, immediateOutcomes: [] };
  }),
}));
const audits: Array<Record<string, unknown>> = [];
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn(async (e: Record<string, unknown>) => { audits.push(e); }) }));

const { queueStatusWebhooks } = await import("../statusWebhooks.server");

beforeEach(() => { endpoints.length = 0; dispatched.length = 0; audits.length = 0; failOrg = ""; delete process.env.STATUS_WEBHOOKS; });

describe("queueStatusWebhooks", () => {
  it("queues (never sends inline) one event per subscribed workspace and audits the count", async () => {
    endpoints.push({ organizationId: "org_a", subscribedEvents: ["status.incident_updated"], revokedAt: null }, { organizationId: "org_b", subscribedEvents: ["deployment.failed"], revokedAt: null });
    const out = await queueStatusWebhooks("status.incident_updated", { incidentId: "inc_1" }, { incidentId: "inc_1", notice: "opened" });
    expect(out).toEqual({ workspaces: 1, queued: 1, failed: 0 });
    expect(dispatched).toEqual([{ organizationId: "org_a", eventKind: "status.incident_updated", data: { incidentId: "inc_1" }, fireImmediately: false }]);
    expect(audits[0]).toMatchObject({ action: "status_webhooks_queued", metadata: { kind: "status.incident_updated", incidentId: "inc_1", workspaces: 1, queued: 1 } });
  });

  it("keeps going past one workspace's failure, and honours STATUS_WEBHOOKS=off", async () => {
    endpoints.push({ organizationId: "org_a", subscribedEvents: ["*"], revokedAt: null }, { organizationId: "org_b", subscribedEvents: ["*"], revokedAt: null });
    failOrg = "org_a";
    expect(await queueStatusWebhooks("status.maintenance_updated", {}, {})).toEqual({ workspaces: 2, queued: 1, failed: 1 });
    process.env.STATUS_WEBHOOKS = "off";
    expect(await queueStatusWebhooks("status.maintenance_updated", {}, {})).toEqual({ workspaces: 0, queued: 0, failed: 0 });
  });

  it("writes no audit when nobody subscribes", async () => {
    expect(await queueStatusWebhooks("status.incident_updated", {}, {})).toEqual({ workspaces: 0, queued: 0, failed: 0 });
    expect(audits).toHaveLength(0);
  });
});
