import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const endpoints: Array<{ id?: string; organizationId: string; subscribedEvents: unknown; revokedAt: Date | null }> = [];
let failOnPage = -1;
const pages: Array<Record<string, unknown>> = [];
vi.mock("@/lib/db", () => ({ prisma: { webhookEndpoint: { findMany: vi.fn(async (args: { take: number; cursor?: { id: string } }) => {
  pages.push(args);
  if (pages.length - 1 === failOnPage) throw new Error("db down");
  const rows = endpoints.map((e, i) => ({ id: e.id ?? `ep_${String(i).padStart(6, "0")}`, ...e }));
  const start = args.cursor ? rows.findIndex((r) => r.id === args.cursor!.id) + 1 : 0;
  return rows.slice(start, start + args.take);
}) } } }));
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

const { queueStatusWebhooks, STATUS_WEBHOOK_PAGE } = await import("../statusWebhooks.server");

beforeEach(() => { endpoints.length = 0; dispatched.length = 0; audits.length = 0; pages.length = 0; failOnPage = -1; failOrg = ""; delete process.env.STATUS_WEBHOOKS; });

describe("queueStatusWebhooks", () => {
  it("queues (never sends inline) one event per subscribed workspace and audits the count", async () => {
    endpoints.push({ organizationId: "org_a", subscribedEvents: ["status.incident_updated"], revokedAt: null }, { organizationId: "org_b", subscribedEvents: ["deployment.failed"], revokedAt: null });
    const out = await queueStatusWebhooks("status.incident_updated", { incidentId: "inc_1" }, { incidentId: "inc_1", notice: "opened" });
    expect(out).toEqual({ workspaces: 1, queued: 1, failed: 0, skipped: 0, unread: false });
    expect(dispatched).toEqual([{ organizationId: "org_a", eventKind: "status.incident_updated", data: { incidentId: "inc_1" }, fireImmediately: false }]);
    expect(audits[0]).toMatchObject({ action: "status_webhooks_queued", metadata: { kind: "status.incident_updated", incidentId: "inc_1", workspaces: 1, queued: 1 } });
  });

  it("keeps going past one workspace's failure, and honours STATUS_WEBHOOKS=off", async () => {
    endpoints.push({ organizationId: "org_a", subscribedEvents: ["*"], revokedAt: null }, { organizationId: "org_b", subscribedEvents: ["*"], revokedAt: null });
    failOrg = "org_a";
    expect(await queueStatusWebhooks("status.maintenance_updated", {}, {})).toEqual({ workspaces: 2, queued: 1, failed: 1, skipped: 0, unread: false });
    process.env.STATUS_WEBHOOKS = "off";
    expect(await queueStatusWebhooks("status.maintenance_updated", {}, {})).toEqual({ workspaces: 0, queued: 0, failed: 0, skipped: 0, unread: false });
  });

  it("writes no audit when nobody subscribes", async () => {
    expect(await queueStatusWebhooks("status.incident_updated", {}, {})).toEqual({ workspaces: 0, queued: 0, failed: 0, skipped: 0, unread: false });
    expect(audits).toHaveLength(0);
  });

  it("reads every page of endpoints, so a workspace past the first page is not left out", async () => {
    for (let i = 0; i < STATUS_WEBHOOK_PAGE; i++) endpoints.push({ organizationId: "org_a", subscribedEvents: ["deployment.failed"], revokedAt: null });
    endpoints.push({ organizationId: "org_late", subscribedEvents: ["status.incident_updated"], revokedAt: null });
    const out = await queueStatusWebhooks("status.incident_updated", {}, {});
    expect(out).toMatchObject({ workspaces: 1, queued: 1, unread: false });
    expect(dispatched.map((d) => d.organizationId)).toEqual(["org_late"]);
    expect(pages).toHaveLength(2);
  });

  it("never reports a failed read as nobody subscribing, and audits it", async () => {
    failOnPage = 0;
    const out = await queueStatusWebhooks("status.incident_updated", {}, { incidentId: "inc_1" });
    expect(out).toEqual({ workspaces: 0, queued: 0, failed: 0, skipped: 0, unread: true });
    expect(audits).toEqual([expect.objectContaining({ action: "status_webhooks_unread", metadata: expect.objectContaining({ kind: "status.incident_updated", incidentId: "inc_1" }) })]);
  });

  it("still queues the workspaces read before a later page fails", async () => {
    endpoints.push({ organizationId: "org_a", subscribedEvents: ["*"], revokedAt: null });
    for (let i = 1; i < STATUS_WEBHOOK_PAGE; i++) endpoints.push({ organizationId: "org_a", subscribedEvents: ["*"], revokedAt: null });
    endpoints.push({ organizationId: "org_b", subscribedEvents: ["*"], revokedAt: null });
    failOnPage = 1;
    const out = await queueStatusWebhooks("status.maintenance_updated", {}, {});
    expect(out).toMatchObject({ workspaces: 1, queued: 1, unread: true });
    expect(audits[0]).toMatchObject({ action: "status_webhooks_unread", metadata: { workspaces: 1, queued: 1 } });
  });

  it("counts subscribed workspaces over the limit as skipped instead of dropping them silently", async () => {
    for (let i = 0; i < 1_002; i++) endpoints.push({ organizationId: `org_${i}`, subscribedEvents: ["*"], revokedAt: null });
    const out = await queueStatusWebhooks("status.incident_updated", {}, {});
    expect(out).toMatchObject({ workspaces: 1_000, skipped: 2, unread: false });
    expect(audits[0]).toMatchObject({ action: "status_webhooks_queued", metadata: { skipped: 2 } });
  });
});
