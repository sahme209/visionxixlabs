import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEvidenceScheduleService, type EvidenceDeps } from "../evidenceScheduleService";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOW = new Date("2027-01-01T01:30:00Z");

function fakeDb() {
  const members: Row[] = [
    { userId: "owner", organizationId: "org", role: "owner", acceptedAt: new Date() },
    { userId: "dev", organizationId: "org", role: "developer", acceptedAt: new Date() },
  ];
  const streams: Row[] = [
    { organizationId: "org", name: "bucket", kind: "s3", config: { bucket: "b" }, enabled: true },
    { organizationId: "org", name: "siem", kind: "http", config: {}, enabled: true },
  ];
  const schedules: Row[] = [];
  const deliveries: Row[] = [];
  let n = 0;
  const match = (r: Row, where: Row) => Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("lte" in v) return r[k] <= v.lte;
      if ("in" in v) return v.in.includes(r[k]);
    }
    return v instanceof Date ? r[k]?.getTime() === v.getTime() : r[k] === v;
  });
  return {
    schedules, deliveries,
    orgMembership: { findUnique: async ({ where }: Row) => members.find((m) => m.userId === where.userId_organizationId.userId && m.organizationId === where.userId_organizationId.organizationId) ?? null },
    auditStream: {
      findUnique: async ({ where }: Row) => streams.find((s) => s.organizationId === where.organizationId_name.organizationId && s.name === where.organizationId_name.name) ?? null,
      findMany: async ({ where }: Row) => streams.filter((s) => match(s, where)),
    },
    evidenceSchedule: {
      findMany: async ({ where }: Row) => schedules.filter((s) => match(s, where)).map((s) => ({ ...s })), // copies, like Prisma
      findFirst: async ({ where }: Row) => schedules.find((s) => match(s, where)) ?? null,
      count: async ({ where }: Row) => schedules.filter((s) => match(s, where)).length,
      create: async ({ data }: Row) => {
        if (schedules.some((s) => s.organizationId === data.organizationId && s.name === data.name)) throw new Error("unique");
        const row = { id: `s${++n}`, enabled: true, lastRunAt: null, lastStatus: null, lastError: null, createdAt: NOW, ...data };
        schedules.push(row); return row;
      },
      update: async ({ where, data }: Row) => Object.assign(schedules.find((s) => s.id === where.id)!, data),
      updateMany: async ({ where, data }: Row) => { const hit = schedules.filter((s) => match(s, where)); hit.forEach((s) => Object.assign(s, data)); return { count: hit.length }; },
      delete: async ({ where }: Row) => { schedules.splice(schedules.findIndex((s) => s.id === where.id), 1); },
    },
    evidenceDelivery: {
      create: async ({ data }: Row) => { const row = { id: `d${++n}`, createdAt: NOW, ...data }; deliveries.push(row); return row; },
      findMany: async ({ where }: Row) => deliveries.filter((d) => match(d, where)),
      findFirst: async ({ where }: Row) => deliveries.find((d) => match(d, where)) ?? null,
    },
  };
}

function setup(over: Partial<EvidenceDeps> = {}) {
  const db = fakeDb();
  const deps = {
    readPack: vi.fn(async () => ({ digest: "abc123", controls: [] })),
    sign: vi.fn(async () => ({ jws: "h.p.s", keyId: "k1", issuer: "https://iss", jwksUri: "https://iss/jwks", audience: "v19:evidence-delivery" })),
    putObject: vi.fn(async ({ key }: { key: (p: string | undefined) => string }) => ({ ok: true as const, key: key("audit/") })),
    dispatch: vi.fn(async () => true),
    audit: vi.fn(async () => true),
    clock: () => NOW,
    ...over,
  };
  return { db, deps, svc: createEvidenceScheduleService(db, deps as EvidenceDeps) };
}

describe("evidence schedules", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => { t = setup(); });

  it("lets owners and admins create schedules, and refuses everyone else", async () => {
    expect(await t.svc.create("org", "dev", { name: "x", framework: "dora", cadence: "quarterly" })).toMatchObject({ ok: false, error: "workspace_admin_required", status: 403 });
    const r = await t.svc.create("org", "owner", { name: "Quarterly DORA", framework: "dora", cadence: "quarterly", destinationStream: "bucket" });
    expect(r).toMatchObject({ ok: true, value: { name: "Quarterly DORA", destinationStream: "bucket", nextRunAt: "2027-04-01T01:00:00.000Z" } });
    expect(t.deps.audit).toHaveBeenCalledWith(expect.objectContaining({ kind: "evidence.schedule_created" }));
  });

  it("only delivers to object-storage streams, and refuses duplicate names", async () => {
    expect(await t.svc.create("org", "owner", { name: "x", framework: "dora", cadence: "monthly", destinationStream: "siem" })).toMatchObject({ ok: false, error: "destination_not_object_stream" });
    expect(await t.svc.create("org", "owner", { name: "x", framework: "dora", cadence: "monthly", destinationStream: "nope" })).toMatchObject({ ok: false, error: "destination_not_object_stream" });
    await t.svc.create("org", "owner", { name: "x", framework: "dora", cadence: "monthly" });
    expect(await t.svc.create("org", "owner", { name: "x", framework: "sox", cadence: "monthly" })).toMatchObject({ ok: false, error: "schedule_name_taken", status: 409 });
  });

  it("runs a due schedule once: signs, writes to the bucket and fires the webhook", async () => {
    await t.svc.create("org", "owner", { name: "Q", framework: "dora", cadence: "quarterly", destinationStream: "bucket" });
    t.db.schedules[0].nextRunAt = new Date("2027-01-01T01:00:00Z");
    const [a, b] = await Promise.all([t.svc.runDue(), t.svc.runDue()]);
    expect(a.delivered + b.delivered).toBe(1);
    expect(t.db.deliveries).toHaveLength(1);
    const d = t.db.deliveries[0];
    expect(d).toMatchObject({ status: "delivered", digest: "abc123", signature: "h.p.s", objectKey: "audit/v19-evidence/org/dora/2026-10-01_2026-12-31_s1.json", trigger: "schedule" });
    expect(t.deps.readPack).toHaveBeenCalledWith("org", "dora", new Date("2026-10-01T00:00:00Z"), new Date("2026-12-31T23:59:59.999Z"));
    expect(t.db.schedules[0].nextRunAt.toISOString()).toBe("2027-04-01T01:00:00.000Z");
    expect(t.deps.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "evidence.pack_delivered", data: expect.objectContaining({ period: "2026 Q4", downloadPath: `/api/v1/compliance/evidence-schedules?deliveryId=${d.id}` }) }));
  });

  it("keeps the pack in V19 when the bucket refuses, and says so", async () => {
    t = setup({ putObject: vi.fn(async () => ({ ok: false as const, error: "s3_put_403" })) });
    await t.svc.create("org", "owner", { name: "M", framework: "sox", cadence: "monthly", destinationStream: "bucket" });
    const r = await t.svc.runNow("org", "owner", t.db.schedules[0].id);
    expect(r).toMatchObject({ ok: true, value: { status: "stored", error: "s3_put_403", signed: true, trigger: "manual", period: "2026-12" } });
    expect(t.deps.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "evidence.delivery_failed" }));
    expect(t.db.schedules[0].lastStatus).toBe("stored");
  });

  it("records a failed delivery when the pack can't be read", async () => {
    t = setup({ readPack: vi.fn(async () => { throw new Error("db"); }) });
    await t.svc.create("org", "owner", { name: "M", framework: "sox", cadence: "monthly" });
    const r = await t.svc.runNow("org", "owner", t.db.schedules[0].id);
    expect(r).toMatchObject({ ok: true, value: { status: "failed", error: "pack_unavailable", signed: false } });
    expect(t.deps.sign).not.toHaveBeenCalled();
  });

  it("skips paused schedules and resumes without back-filling", async () => {
    await t.svc.create("org", "owner", { name: "M", framework: "sox", cadence: "monthly" });
    const id = t.db.schedules[0].id;
    await t.svc.setEnabled("org", "owner", id, false);
    t.db.schedules[0].nextRunAt = new Date("2026-06-01T01:00:00Z");
    expect(await t.svc.runDue()).toEqual({ due: 0, delivered: 0, failed: 0 });
    await t.svc.setEnabled("org", "owner", id, true);
    expect(t.db.schedules[0].nextRunAt.toISOString()).toBe("2027-02-01T01:00:00.000Z");
  });

  it("keeps delivered packs downloadable after the schedule is removed", async () => {
    await t.svc.create("org", "owner", { name: "M", framework: "pci", cadence: "monthly" });
    const run = await t.svc.runNow("org", "owner", t.db.schedules[0].id);
    const deliveryId = run.ok ? run.value.id : "";
    expect(await t.svc.remove("org", "dev", t.db.schedules[0].id)).toMatchObject({ ok: false, status: 403 });
    expect(await t.svc.remove("org", "owner", t.db.schedules[0].id)).toMatchObject({ ok: true });
    const dl = await t.svc.download("org", deliveryId);
    expect(dl).toMatchObject({ ok: true, value: { format: "v19.evidence-delivery.v1", pack: { digest: "abc123" }, signature: { algorithm: "RS256", jws: "h.p.s" } } });
    expect(await t.svc.download("other-org", deliveryId)).toMatchObject({ ok: false, status: 404 });
  });
});
