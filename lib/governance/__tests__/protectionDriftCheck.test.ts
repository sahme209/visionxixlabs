// @vitest-environment node
// The daily protection check: one environment failing does not stop the others, and the run stops starting
// new GitHub reads after its time budget, counting the rest as deferred instead of running past the route limit.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rows: [] as unknown[],
  token: vi.fn(),
  findFirst: vi.fn(async () => null),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { inboundWebhookDelivery: { findMany: async () => m.rows }, auditEvent: { findFirst: m.findFirst } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/changes/observedChangeStore", () => ({ ingestObservedChanges: vi.fn(async () => undefined) }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({
  resolveTenantScopedToken: m.token,
  parseRepositoryFullName: (full: string) => { const [owner, repo] = full.split("/"); return owner && repo ? { owner, repo } : null; },
}));

import { checkProtectionDrift, PROTECTION_CHECK_BUDGET_MS } from "../protectionDriftCheck";

const delivery = (i: number) => ({ organizationId: `org_${i}`, deliveryId: `d${i}`, receivedAt: new Date("2026-12-07T10:00:00Z"), payloadJson: { action: "requested", environment: "production", repository: { full_name: `Acme/api${i}` } } });

beforeEach(() => {
  vi.stubEnv("GITHUB_APP_ID", "42");
  m.rows = [1, 2, 3, 4, 5, 6].map(delivery);
  m.token.mockReset();
  m.token.mockResolvedValue({ ok: true, token: "t" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ custom_deployment_protection_rules: [{ app: { id: 42 } }] }), { status: 200 })));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("keeps checking the other environments when one fails", async () => {
  m.token.mockImplementationOnce(async () => { throw new Error("db down"); });
  const r = await checkProtectionDrift(new Date("2026-12-08T00:00:00Z"));
  expect(r.checked).toBe(5);
  expect(r.unknown).toBe(1);
  expect(r.deferred).toBe(0);
});

it("stops starting new checks once the time budget is spent", async () => {
  let t = 0;
  // Each check advances the clock past a third of the budget, so later ones are deferred, not run.
  vi.stubGlobal("fetch", vi.fn(async () => { t += PROTECTION_CHECK_BUDGET_MS / 3 + 1; return new Response(JSON.stringify({ custom_deployment_protection_rules: [{ app: { id: 42 } }] }), { status: 200 }); }));
  const r = await checkProtectionDrift(new Date("2026-12-08T00:00:00Z"), () => t);
  expect(r.checked + r.deferred).toBe(6);
  expect(r.deferred).toBeGreaterThan(0);
});
