import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const findEndpoints = vi.fn();
const findDeliveries = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { webhookEndpoint: { findMany: (...a: unknown[]) => findEndpoints(...a) }, webhookDelivery: { findMany: (...a: unknown[]) => findDeliveries(...a) } } }));

import { parseEvents, readWebhookHealthFacts } from "../webhookHealthFacts";

beforeEach(() => { findEndpoints.mockReset(); findDeliveries.mockReset(); });

describe("readWebhookHealthFacts", () => {
  it("reads live webhooks and their non-test deliveries", async () => {
    findEndpoints.mockResolvedValue([{ id: "e1", name: "A", subscribedEvents: ["*", 3], consecutiveFailures: 0, autoDisableThreshold: 50 }]);
    findDeliveries.mockResolvedValue([]);
    const f = await readWebhookHealthFacts("org1", new Date("2026-12-09T00:00:00Z"));
    expect(f?.endpoints[0].subscribedEvents).toEqual(["*"]);
    expect(findEndpoints.mock.calls[0][0].where).toMatchObject({ organizationId: "org1", revokedAt: null });
    expect(findDeliveries.mock.calls[0][0].where).toMatchObject({ organizationId: "org1", eventKind: { not: "webhook.ping" } });
    expect(f?.capped).toBe(false);
  });

  it("skips the delivery read when there are no webhooks", async () => {
    findEndpoints.mockResolvedValue([]);
    const f = await readWebhookHealthFacts("org1");
    expect(f).toEqual({ endpoints: [], deliveries: [], capped: false });
    expect(findDeliveries).not.toHaveBeenCalled();
  });

  it("returns null instead of throwing when a read fails", async () => {
    findEndpoints.mockResolvedValue([{ id: "e1", name: "A", subscribedEvents: [], consecutiveFailures: 0, autoDisableThreshold: 50 }]);
    findDeliveries.mockRejectedValue(new Error("down"));
    expect(await readWebhookHealthFacts("org1")).toBeNull();
    expect(parseEvents("nope")).toEqual([]);
  });
});
