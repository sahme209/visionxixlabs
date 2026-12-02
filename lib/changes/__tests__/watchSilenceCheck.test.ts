// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  envs: vi.fn(async (): Promise<unknown[]> => []),
  seen: vi.fn(async (): Promise<unknown[]> => []),
  announced: vi.fn(async (): Promise<unknown[]> => []),
  audit: vi.fn(async () => true),
  webhook: vi.fn(async () => ({})),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs }, observedChange: { groupBy: m.seen }, auditEvent: { groupBy: m.announced } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));
import { checkSilentWatches } from "../watchSilenceCheck";

const DAY = 86_400_000;
const now = new Date("2026-12-02T06:40:00Z");
const ago = (d: number) => new Date(now.getTime() - d * DAY);
beforeEach(() => vi.clearAllMocks());

it("does nothing when no environment watches a cloud account", async () => {
  m.envs.mockResolvedValueOnce([{ id: "x", name: "Web", tags: ["team:web", "cloud:"], organizationId: "o", updatedAt: ago(30) }]);
  expect(await checkSilentWatches(now)).toEqual({ watched: 0, silent: 0, announced: 0 });
  expect(m.seen).not.toHaveBeenCalled();
});

it("announces silent watches once, to the owning workspace, and skips already-announced ones", async () => {
  m.envs.mockResolvedValueOnce([
    { id: "a", name: "Prod EU", tags: ["cloud:aws-111111111111"], organizationId: "o1", updatedAt: ago(30) },
    { id: "b", name: "Prod US", tags: ["cloud:azure-sub"], organizationId: "o2", updatedAt: ago(30) },
    { id: "c", name: "Payments", tags: ["cloud:gcp-pay"], organizationId: "o1", updatedAt: ago(30) },
    { id: "d", name: "Live", tags: ["cloud:k8s-live"], organizationId: "o1", updatedAt: ago(30) },
  ]);
  m.seen.mockResolvedValueOnce([{ environmentId: "a", _max: { occurredAt: ago(9) } }, { environmentId: "d", _max: { occurredAt: ago(1) } }, { environmentId: "c", _max: { occurredAt: ago(20) } }]);
  m.announced.mockResolvedValueOnce([{ subjectId: "c", _max: { createdAt: ago(3) } }]);
  expect(await checkSilentWatches(now)).toEqual({ watched: 4, silent: 3, announced: 2 });
  expect(m.webhook).toHaveBeenCalledTimes(2);
  expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o2", eventKind: "change.watch_silent", data: expect.objectContaining({ environmentId: "b", state: "never", lastSeenAt: null, accounts: ["azure-sub"] }) }));
  expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o1", eventKind: "change.watch_silent", data: expect.objectContaining({ environmentId: "a", state: "quiet", lastSeenAt: ago(9).toISOString() }) }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "change.watch_silent", subjectKind: "environment", subjectId: "a", organizationId: "o1" }));
});

it("keeps announcing when an audit write fails", async () => {
  m.envs.mockResolvedValueOnce([{ id: "b", name: "Prod US", tags: ["cloud:azure-sub"], organizationId: "o2", updatedAt: ago(30) }]);
  m.audit.mockRejectedValueOnce(new Error("down"));
  expect(await checkSilentWatches(now)).toMatchObject({ announced: 1 });
  expect(m.webhook).toHaveBeenCalledTimes(1);
});
