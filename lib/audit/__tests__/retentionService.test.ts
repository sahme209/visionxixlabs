/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAuditRetentionService } from "../retentionService";
import { buildSeal, signSeal, verifySeals, type SealableEvent, type SealRecord } from "../sealKernel";
import { checkPurgeSignature } from "../retentionKernel";

const DAY = 86_400_000;
const now = new Date("2026-12-05T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * DAY);
const KEY = "k".repeat(40);
const ev = (id: string, at: Date): SealableEvent & { organizationId: string } => ({ id, organizationId: "o", kind: "deploy", subjectKind: "env", subjectId: "prod", outcome: "ok", summary: "x", actorUserId: "u", correlationId: null, detailJson: null, createdAt: at });
const inWindow = (rows: any[], where: any) => rows.filter((r) => r.organizationId === where.organizationId && r.createdAt > where.createdAt.gt && r.createdAt <= where.createdAt.lte);

function fakeDb() {
  const st = { events: [] as any[], records: [] as any[], seals: [] as any[], policy: null as any, holds: [] as any[], streams: [] as any[], members: { owner: "owner", admin: "admin", viewer: "read_only" } as Record<string, string> };
  const db: any = {
    st,
    orgMembership: {
      findUnique: async ({ where }: any) => (st.members[where.userId_organizationId.userId] ? { role: st.members[where.userId_organizationId.userId], acceptedAt: now } : null),
      findFirst: async () => ({ createdAt: ago(1000) }),
    },
    auditRetentionPolicy: {
      findUnique: async () => st.policy,
      upsert: async ({ create, update }: any) => { st.policy = st.policy ? { ...st.policy, ...update } : { lastRunPurged: 0, ...create }; return st.policy; },
      update: async ({ data }: any) => { st.policy = { ...st.policy, ...data }; return st.policy; },
    },
    auditLegalHold: {
      findMany: async ({ where }: any) => st.holds.filter((h) => where.releasedAt === null ? !h.releasedAt : true),
      create: async ({ data }: any) => { const h = { id: `h${st.holds.length + 1}`, createdAt: now, releasedAt: null, ...data }; st.holds.push(h); return h; },
      updateMany: async ({ where, data }: any) => { const h = st.holds.find((x) => x.id === where.id && !x.releasedAt); if (!h) return { count: 0 }; Object.assign(h, data); return { count: 1 }; },
      findUnique: async ({ where }: any) => st.holds.find((h) => h.id === where.id) ?? null,
    },
    auditStream: { findMany: async () => st.streams },
    auditSeal: {
      findMany: async () => st.seals,
      findUnique: async ({ where }: any) => st.seals.find((s) => s.sequence === where.organizationId_sequence.sequence) ?? null,
      updateMany: async ({ where, data }: any) => { const s = st.seals.find((x) => x.id === where.id && !x.purgedAt); if (!s) return { count: 0 }; Object.assign(s, data); return { count: 1 }; },
    },
    auditEvent: { findMany: async ({ where }: any) => inWindow(st.events, where), deleteMany: async ({ where }: any) => { const keep = st.events.filter((e) => !inWindow([e], where).length); const n = st.events.length - keep.length; st.events = keep; return { count: n }; } },
    secureAuditRecord: { findMany: async ({ where }: any) => inWindow(st.records, where), deleteMany: async ({ where }: any) => { st.records = st.records.filter((r) => !inWindow([r], where).length); return { count: 0 }; } },
  };
  db.$transaction = async (fn: any) => fn(db);
  return db;
}

function sealHistory(db: any, windows: Array<[number, string[]]>) {
  let prev: SealRecord | null = null;
  for (const [toDays, ids] of windows) {
    const events = ids.map((id, i) => ev(id, new Date(ago(toDays).getTime() - (i + 1) * 60_000)));
    db.st.events.push(...events);
    const s = buildSeal({ organizationId: "o", previous: prev, toCreatedAt: ago(toDays), events, records: [], genesisFrom: new Date(0) });
    const row = { id: `s${s.sequence}`, ...s, ...signSeal(s.sealHash, KEY), purgedAt: null };
    db.st.seals.push(row); prev = row;
  }
}

let db: any; let deps: any;
beforeEach(() => {
  db = fakeDb();
  deps = { signingKey: () => KEY, dispatch: vi.fn(async () => true), audit: vi.fn(async () => true), clock: () => now };
});

describe("who can change retention and holds (membership role)", () => {
  it("only owners set retention; admins can place holds; only owners release them, with a note", async () => {
    const svc = createAuditRetentionService(db, deps);
    expect(await svc.setPolicy("o", "admin", { retentionDays: 365 })).toMatchObject({ ok: false, error: "owner_required", status: 403 });
    expect(await svc.placeHold("o", "viewer", { name: "x", reason: "y" })).toMatchObject({ ok: false, error: "admin_required" });
    const h = await svc.placeHold("o", "admin", { name: "Smith v. Acme", reason: "Litigation hold from counsel", fromDate: "2025-01-01" });
    expect(h).toMatchObject({ ok: true, value: { name: "Smith v. Acme", active: true } });
    expect(deps.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "audit.legal_hold_placed" }));
    expect(await svc.releaseHold("o", "admin", "h1", "done")).toMatchObject({ ok: false, error: "owner_required" });
    expect(await svc.releaseHold("o", "owner", "h1", " ")).toMatchObject({ ok: false, error: "release_note_required" });
    expect(await svc.releaseHold("o", "owner", "h1", "Case settled")).toMatchObject({ ok: true, value: { active: false, releaseNote: "Case settled" } });
    expect(await svc.releaseHold("o", "owner", "h1", "again")).toMatchObject({ ok: false, error: "hold_not_found" });
  });
  it("records each retention change in the audit log", async () => {
    const svc = createAuditRetentionService(db, deps);
    const r = await svc.setPolicy("o", "owner", { retentionDays: 365, requireStreamed: false });
    expect(r).toMatchObject({ ok: true, value: { applied: "after_cooling_off" } });
    expect(deps.audit).toHaveBeenCalledWith(expect.objectContaining({ kind: "audit.retention_policy_changed", actorUserId: "owner" }));
  });
});

describe("hourly removal", () => {
  beforeEach(() => {
    sealHistory(db, [[500, ["a", "b"]], [450, ["c"]], [100, ["d"]]]);
    db.st.policy = { organizationId: "o", retentionDays: 365, pendingRetentionDays: null, pendingEffectiveAt: null, requireStreamed: false, lastRunPurged: 0 };
  });

  it("removes old sealed windows, marks the seals purged with a signature, and the chain still verifies", async () => {
    const svc = createAuditRetentionService(db, deps);
    const r = await svc.run("o");
    expect(r).toMatchObject({ purged: 2, events: 3, stoppedBy: "not_old_enough" });
    expect(db.st.events.map((e: any) => e.id)).toEqual(["d"]);
    for (const s of db.st.seals.slice(0, 2)) expect(checkPurgeSignature(s, KEY)).toBe("valid");
    const v = verifySeals(db.st.seals, (s) => inWindow(db.st.events, { organizationId: "o", createdAt: { gt: s.fromCreatedAt, lte: s.toCreatedAt } }));
    expect(v.intact).toBe(true);
    expect(v.verdicts.map((x) => x.status)).toEqual(["purged", "purged", "intact"]);
    expect(deps.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "audit.retention_purged", data: expect.objectContaining({ windows: 2, events: 3 }) }));
    expect(db.st.policy).toMatchObject({ lastRunPurged: 2, lastRunStoppedBy: "not_old_enough" });
  });

  it("never removes a window under an active legal hold", async () => {
    db.st.holds.push({ id: "h1", organizationId: "o", fromDate: ago(470), toDate: ago(460), releasedAt: null });
    await createAuditRetentionService(db, deps).run("o");
    expect(db.st.events.map((e: any) => e.id).sort()).toEqual(["c", "d"]);
  });

  it("removes nothing without the audit signing key", async () => {
    const r = await createAuditRetentionService(db, { ...deps, signingKey: () => null }).run("o");
    expect(r).toMatchObject({ purged: 0, stoppedBy: "signing_key_required" });
    expect(db.st.events).toHaveLength(4);
  });

  it("keeps a window that no longer matches its seal as evidence and raises the integrity alert", async () => {
    db.st.events[0].summary = "edited";
    const r = await createAuditRetentionService(db, deps).run("o");
    expect(r).toMatchObject({ purged: 0, stoppedBy: "window_altered" });
    expect(db.st.events).toHaveLength(4);
    expect(deps.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "audit.integrity_failed" }));
  });

  it("waits for an audit stream to deliver the window when the policy asks", async () => {
    db.st.policy.requireStreamed = true;
    db.st.streams = [{ enabled: true, cursorAt: ago(480), deliveredFrom: null, createdAt: ago(1100) }];
    const r = await createAuditRetentionService(db, deps).run("o");
    expect(r).toMatchObject({ purged: 1, stoppedBy: "not_streamed" });
  });

  it("does not count history from before a stream started as delivered", async () => {
    db.st.policy.requireStreamed = true;
    db.st.streams = [{ enabled: true, cursorAt: now, deliveredFrom: ago(900), createdAt: ago(900) }];
    expect(await createAuditRetentionService(db, deps).run("o")).toMatchObject({ purged: 0, stoppedBy: "not_streamed" });
  });

  it("does nothing while a shorter period is still cooling off", async () => {
    db.st.policy = { ...db.st.policy, retentionDays: null, pendingRetentionDays: 365, pendingEffectiveAt: new Date(now.getTime() + DAY) };
    const svc = createAuditRetentionService(db, deps);
    expect((await svc.run("o")).purged).toBe(0);
    const view = await svc.view("o");
    expect(view.policy).toMatchObject({ retentionDays: null, pendingRetentionDays: 365 });
    expect(view.next.stoppedBy).toBe("retention_off");
  });
});

describe("the panel reads on the real database shape", () => {
  it("shows retention for a workspace even though there is no Organization model", async () => {
    const db = fakeDb();
    expect(db.organization).toBeUndefined();
    const svc = createAuditRetentionService(db, { signingKey: () => "k".repeat(40), dispatch: async () => {}, audit: async () => {} } as any);
    const view = await svc.view("o");
    expect(view.policy).toBeDefined();
  });
  it("still shows retention when the membership history can't be read", async () => {
    const db = fakeDb();
    db.orgMembership.findFirst = async () => { throw new Error("down"); };
    const svc = createAuditRetentionService(db, { signingKey: () => "k".repeat(40), dispatch: async () => {}, audit: async () => {} } as any);
    await expect(svc.view("o")).resolves.toBeDefined();
  });
});
