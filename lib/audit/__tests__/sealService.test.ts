import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ events: [] as Array<Record<string, unknown>>, records: [] as Array<Record<string, unknown>>, seals: [] as Array<Record<string, unknown>> }));
const inWindow = (rows: Array<Record<string, unknown>>, where: { organizationId: string; createdAt: { gt: Date; lte?: Date } }) => rows.filter((r) => r.organizationId === where.organizationId && (r.createdAt as Date) > where.createdAt.gt && (!where.createdAt.lte || (r.createdAt as Date) <= where.createdAt.lte));
vi.mock("@/lib/db", () => ({ prisma: {
  auditSeal: { findFirst: async () => m.seals.at(-1) ?? null, findMany: async () => m.seals, create: async ({ data }: { data: Record<string, unknown> }) => { m.seals.push(data); return data; } },
  auditEvent: { findMany: async ({ where }: { where: never }) => inWindow(m.events, where), count: async ({ where }: { where: { organizationId: string; createdAt: { gt: Date }; NOT?: { kind: string } } }) => inWindow(m.events, where as never).filter((e) => !where.NOT || e.kind !== where.NOT.kind).length },
  secureAuditRecord: { findMany: async ({ where }: { where: never }) => inWindow(m.records, where), count: async ({ where }: { where: never }) => inWindow(m.records, where).length },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async (_r: unknown, e: Record<string, unknown>) => { m.events.push({ id: `seal_note_${m.events.length}`, subjectKind: "audit_seal", outcome: "success", actorUserId: null, correlationId: null, detailJson: e.detailJson, ...e, createdAt: new Date() }); } }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn() }));
import { sealOrganizationAudit, verifyOrganizationAudit } from "../sealService";

const old = new Date(Date.now() - 3_600_000);
const event = (id: string) => ({ id, organizationId: "o", kind: "deploy", subjectKind: "env", subjectId: "prod", outcome: "success", summary: "x", actorUserId: "u", correlationId: null, detailJson: null, createdAt: old });
const record = (id: string, action = "role.change") => ({ id, organizationId: "o", actorUserId: "u", actorKind: "user", action, outcome: "success", entityRef: null, correlationId: "c", source: "live", occurredAt: old, detail: { to: "admin" }, errorCode: null, createdAt: old });

beforeEach(() => { m.events = [event("e1")]; m.records = [record("r1"), record("r2", "api_key.created")]; m.seals = []; });

describe("customer round 18: one seal covers both audit stores", () => {
  it("seals workforce records too, and reports all sealed right after sealing", async () => {
    const r = await sealOrganizationAudit("o");
    expect(r).toMatchObject({ ok: true, sealed: { version: 2, eventCount: 1, recordCount: 2 } });
    const v = await verifyOrganizationAudit("o");
    expect(v).toMatchObject({ intact: true, unsealedCount: 0, unsealedRecordCount: 0, allSealed: true });
  });
  it("counts events from the seal's own two-minute window separately from older unsealed events", async () => {
    m.records.push({ ...record("r_recent", "desktop.session.used"), createdAt: new Date(), occurredAt: new Date() });
    await sealOrganizationAudit("o");
    const v = await verifyOrganizationAudit("o");
    expect(v).toMatchObject({ allSealed: false, unsealedCount: 0, unsealedRecordCount: 1, recentUnsealedCount: 1 });
  });
  it("detects an edited workforce record", async () => {
    await sealOrganizationAudit("o");
    m.records[1] = { ...m.records[1], detail: { to: "viewer" } };
    const v = await verifyOrganizationAudit("o");
    expect(v.intact).toBe(false);
    expect(v.verdicts[0]).toMatchObject({ status: "records_changed" });
  });
  it("seals a window that has only workforce records", async () => {
    m.events = [];
    expect(await sealOrganizationAudit("o")).toMatchObject({ ok: true, sealed: { eventCount: 0, recordCount: 2 } });
  });
});

describe("signed seals: a key the database never holds", () => {
  const KEY = "k".repeat(40);
  it("signs new seals when AUDIT_SIGNING_KEY is set and verifies them", async () => {
    process.env.AUDIT_SIGNING_KEY = KEY;
    try {
      const r = await sealOrganizationAudit("o");
      expect(r).toMatchObject({ ok: true, sealed: { signature: expect.stringMatching(/^[0-9a-f]{64}$/), signatureKeyId: expect.any(String) } });
      expect(await verifyOrganizationAudit("o")).toMatchObject({ intact: true, signedSealCount: 1, signingKeyConfigured: true });
    } finally { delete process.env.AUDIT_SIGNING_KEY; }
  });
  it("detects a chain rebuilt without the key: a bad signature or a stripped one", async () => {
    process.env.AUDIT_SIGNING_KEY = KEY;
    try {
      await sealOrganizationAudit("o", new Date(Date.now() - 20 * 60_000));
      m.events.push({ ...event("e2"), createdAt: new Date(Date.now() - 10 * 60_000) });
      expect((await sealOrganizationAudit("o")).ok).toBe(true);
      expect(m.seals).toHaveLength(2);
      m.seals[0] = { ...m.seals[0], signature: "0".repeat(64) };
      let v = await verifyOrganizationAudit("o");
      expect(v.intact).toBe(false);
      expect(v.verdicts[0]).toMatchObject({ status: "signature_invalid" });
      m.seals[0] = { ...m.seals[0], signature: undefined };
      m.seals[1] = { ...m.seals[1], signature: null, signatureKeyId: null };
      // Both unsigned now: nothing proves a signature existed, so it reads as unsigned, not forged.
      v = await verifyOrganizationAudit("o");
      expect(v.signedSealCount).toBe(0);
    } finally { delete process.env.AUDIT_SIGNING_KEY; }
  });
});

describe("audit retention: removed history", () => {
  it("flags a window marked purged without V19's purge signature", async () => {
    await sealOrganizationAudit("o");
    Object.assign(m.seals[0], { purgedAt: new Date(), purgeSignature: null });
    m.events = m.events.filter((e) => e.kind === "audit.sealed");
    m.records = [];
    const v = await verifyOrganizationAudit("o");
    expect(v.intact).toBe(false);
    expect(v.verdicts[0]).toEqual({ sequence: 1, status: "purge_unverified" });
    expect(v.purgedSealCount).toBe(1);
  });
});
