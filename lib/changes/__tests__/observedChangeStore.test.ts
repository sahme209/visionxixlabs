// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  envFindMany: vi.fn(async (_args: unknown) => [{ id: "env-prod", tags: ["cloud:aws-111122223333", "deployer:Deployer"] }]),
  execFindMany: vi.fn(async (_args: unknown) => [] as unknown[]),
  govFindMany: vi.fn(async (_args: unknown) => [] as unknown[]),
  findUnique: vi.fn(async () => null),
  create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: `oc-${String(data.eventId)}` })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findMany: m.envFindMany },
  deploymentExecution: { findMany: m.execFindMany },
  governedChange: { findMany: m.govFindMany },
  observedChange: { findUnique: m.findUnique, create: m.create },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => true) }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn(async () => undefined) }));

import { ingestObservedChanges } from "../observedChangeStore";

const record = (id: string) => ({ eventID: id, eventTime: "2026-12-01T12:00:00Z", eventName: "PutBucketPolicy", recipientAccountId: "111122223333", eventSource: "s3.amazonaws.com", userIdentity: { arn: "arn:aws:sts::111122223333:assumed-role/Admin/alice" } });
const now = new Date("2026-12-01T12:05:00Z");

beforeEach(() => { vi.clearAllMocks(); });

describe("customer round 23: bypass detection at fleet scale", () => {
  it("reads only the environments that watch the accounts in the batch, and their activity", async () => {
    const r = await ingestObservedChanges({ organizationId: "o", provider: "aws_cloudtrail", records: [record("e1")], now });
    expect(r).toMatchObject({ ok: true, summary: { unexplained: 1, unwatched: 0 } });
    expect(m.envFindMany.mock.calls[0][0]).toMatchObject({ where: { organizationId: "o", tags: { hasSome: ["cloud:aws-111122223333"] } } });
    expect(m.execFindMany.mock.calls[0][0]).toMatchObject({ where: { environmentId: { in: ["env-prod"] } } });
    expect(m.govFindMany.mock.calls[0][0]).toMatchObject({ where: { environmentId: { in: ["env-prod"] } } });
  });
  it("counts a record that a concurrent re-delivery already stored as a duplicate instead of failing the batch", async () => {
    m.create.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
    const r = await ingestObservedChanges({ organizationId: "o", provider: "aws_cloudtrail", records: [record("e1"), record("e2")], now });
    expect(r).toMatchObject({ ok: true, summary: { duplicates: 1, unexplained: 1 } });
  });
  it("still fails the batch on a real database error", async () => {
    m.create.mockRejectedValueOnce(new Error("connection reset"));
    expect(await ingestObservedChanges({ organizationId: "o", provider: "aws_cloudtrail", records: [record("e1")], now })).toEqual({ ok: false, error: "changes_unavailable" });
  });
});
