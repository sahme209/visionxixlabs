/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Audit retention and legal hold service. Composes the pure retention kernel with a database client.
 *
 * Authority, always from the membership role (an elevation never counts here):
 *   - set the retention period: owners only;
 *   - place a legal hold: owners and admins;
 *   - release a legal hold: owners only, with a note.
 * Removal runs from the hourly seal job. It never removes anything without the audit signing key,
 * never touches a window under an active legal hold, and re-verifies each window right before it
 * deletes it, inside the same transaction that marks the seal purged.
 */
import { checkSealSignature, eventsRoot, recordsRoot, sealHash, SEALABLE_EVENT_SELECT, SEALABLE_RECORD_SELECT, type SealableEvent, type SealableRecord } from "./sealKernel";
import {
  checkLegalHoldInput, decideRetentionChange, DEFAULT_RETENTION_POLICY, effectiveRetention, planRetention, signPurge,
  type RetentionPlan, type RetentionPolicyState, type StreamCoverage,
} from "./retentionKernel";

type Db = any;
type Fail = { ok: false; error: string; status: number };
type Ok<T> = { ok: true; value: T };
const fail = (error: string, status: number): Fail => ({ ok: false, error, status });

export interface RetentionDeps {
  /** The audit signing key (AUDIT_SIGNING_KEY), or null when unset. */
  signingKey: () => string | null;
  dispatch: (e: { organizationId: string; eventKind: string; data: Record<string, unknown> }) => Promise<unknown>;
  audit: (e: { organizationId: string; kind: string; subjectKind: string; subjectId: string; summary: string; actorUserId?: string | null; outcome?: string; detailJson?: unknown }) => Promise<unknown>;
  clock?: () => Date;
}

export interface LegalHoldView {
  id: string; name: string; reason: string; matter: string | null; fromDate: string | null; toDate: string | null;
  createdByUserId: string; createdAt: string; releasedAt: string | null; releasedByUserId: string | null; releaseNote: string | null; active: boolean;
}

export interface RetentionView {
  policy: { retentionDays: number | null; pendingRetentionDays: number | null; pendingEffectiveAt: string | null; requireStreamed: boolean; updatedAt: string | null; lastRunAt: string | null; lastRunPurged: number; lastRunStoppedBy: string | null };
  holds: LegalHoldView[];
  activeHoldCount: number;
  seals: { total: number; purged: number; oldestKeptFrom: string | null };
  /** What the next run would do right now. */
  next: { cutoff: string | null; windows: number; held: number; stoppedBy: string };
  signingKeyConfigured: boolean;
  streams: { enabled: number };
  checkedAt: string;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const MAX_HOLDS = 200;
const PURGE_TX_TIMEOUT_MS = 60_000;

function holdView(h: any, now: Date): LegalHoldView {
  return { id: h.id, name: h.name, reason: h.reason, matter: h.matter ?? null, fromDate: iso(h.fromDate), toDate: iso(h.toDate), createdByUserId: h.createdByUserId, createdAt: iso(h.createdAt)!, releasedAt: iso(h.releasedAt), releasedByUserId: h.releasedByUserId ?? null, releaseNote: h.releaseNote ?? null, active: !h.releasedAt || h.releasedAt.getTime() > now.getTime() };
}

export function createAuditRetentionService(db: Db, deps: RetentionDeps) {
  const now = () => deps.clock?.() ?? new Date();

  async function memberRole(organizationId: string, userId: string): Promise<string | null> {
    const m = await db.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { role: true, acceptedAt: true } });
    return m?.acceptedAt && m.role ? String(m.role) : null;
  }

  async function policyRow(organizationId: string): Promise<RetentionPolicyState & Record<string, any>> {
    const row = await db.auditRetentionPolicy.findUnique({ where: { organizationId } });
    return row ? { ...row } : { ...DEFAULT_RETENTION_POLICY };
  }

  async function activeHolds(organizationId: string) {
    return db.auditLegalHold.findMany({ where: { organizationId, releasedAt: null }, select: { fromDate: true, toDate: true } });
  }

  async function coverage(organizationId: string, policy: RetentionPolicyState): Promise<{ coverage?: StreamCoverage[]; enabled: number }> {
    const streams: Array<{ enabled: boolean; cursorAt: Date; deliveredFrom: Date | null; createdAt: Date }> = await db.auditStream.findMany({ where: { organizationId, enabled: true }, select: { enabled: true, cursorAt: true, deliveredFrom: true, createdAt: true } });
    const list = streams.map((s) => ({ from: s.deliveredFrom ?? s.createdAt, through: s.cursorAt }));
    return { coverage: policy.requireStreamed ? list : undefined, enabled: streams.length };
  }

  async function plan(organizationId: string, at: Date): Promise<{ plan: RetentionPlan; policy: RetentionPolicyState & Record<string, any>; seals: any[]; enabledStreams: number }> {
    const policy = await policyRow(organizationId);
    const [seals, holds, cov, org, archivedRows] = await Promise.all([
      db.auditSeal.findMany({ where: { organizationId }, orderBy: { sequence: "asc" }, take: 10_000, select: { id: true, sequence: true, fromCreatedAt: true, toCreatedAt: true, purgedAt: true } }),
      activeHolds(organizationId),
      coverage(organizationId, policy),
      // There is no Organization table: the workspace's history starts with its first membership.
      // Never call a model that may not exist without a guard; a throw here took the whole panel down.
      (db.orgMembership?.findFirst?.({ where: { organizationId }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }) ?? Promise.resolve(null)).catch(() => null),
      // Windows in the sealed archive are a copy outside V19 too (lib/audit/sealedArchive.ts).
      (db.sealedArchiveObject?.findMany({ where: { organizationId }, select: { sequence: true }, take: 10_000 }) ?? Promise.resolve([])).catch(() => []),
    ]);
    const archived = new Set<number>((archivedRows as Array<{ sequence: number }>).map((r) => r.sequence));
    const p = planRetention({ policy, seals, holds, streamCoverage: cov.coverage, archived, historyStart: org?.createdAt ?? undefined, now: at });
    return { plan: p, policy, seals, enabledStreams: cov.enabled };
  }

  async function view(organizationId: string): Promise<RetentionView> {
    const at = now();
    const [{ plan: p, policy, seals, enabledStreams }, holds] = await Promise.all([
      plan(organizationId, at),
      db.auditLegalHold.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: MAX_HOLDS }),
    ]);
    const eff = effectiveRetention(policy, at);
    const kept = seals.find((s: any) => !s.purgedAt);
    const views = holds.map((h: any) => holdView(h, at));
    return {
      policy: { retentionDays: eff.retentionDays, pendingRetentionDays: eff.pendingRetentionDays, pendingEffectiveAt: iso(eff.pendingEffectiveAt), requireStreamed: eff.requireStreamed, updatedAt: iso(policy.updatedAt), lastRunAt: iso(policy.lastRunAt), lastRunPurged: policy.lastRunPurged ?? 0, lastRunStoppedBy: policy.lastRunStoppedBy ?? null },
      holds: views,
      activeHoldCount: views.filter((h: LegalHoldView) => h.active).length,
      seals: { total: seals.length, purged: seals.filter((s: any) => s.purgedAt).length, oldestKeptFrom: kept ? iso(kept.fromCreatedAt) : null },
      next: { cutoff: iso(p.cutoff), windows: p.purge.length, held: p.held.length, stoppedBy: deps.signingKey() || p.purge.length === 0 ? p.stoppedBy : "signing_key_required" },
      signingKeyConfigured: deps.signingKey() !== null,
      streams: { enabled: enabledStreams },
      checkedAt: at.toISOString(),
    };
  }

  async function setPolicy(organizationId: string, userId: string, input: { retentionDays: unknown; requireStreamed?: unknown }): Promise<Ok<{ applied: string; view: RetentionView }> | Fail> {
    if ((await memberRole(organizationId, userId)) !== "owner") return fail("owner_required", 403);
    const at = now();
    const current = await policyRow(organizationId);
    const d = decideRetentionChange(current, input, at);
    if (!d.ok) return fail(d.error, 400);
    if (d.applied !== "unchanged") {
      const data = { retentionDays: d.next.retentionDays, pendingRetentionDays: d.next.pendingRetentionDays, pendingEffectiveAt: d.next.pendingEffectiveAt, requireStreamed: d.next.requireStreamed, updatedByUserId: userId };
      await db.auditRetentionPolicy.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
      const what = d.next.pendingRetentionDays !== null ? `${d.next.pendingRetentionDays} days from ${d.next.pendingEffectiveAt!.toISOString().slice(0, 10)} (cooling-off)` : d.next.retentionDays === null ? "keep everything" : `${d.next.retentionDays} days`;
      await deps.audit({ organizationId, kind: "audit.retention_policy_changed", subjectKind: "audit_retention", subjectId: organizationId, actorUserId: userId, summary: `Audit retention set to ${what}${d.next.requireStreamed ? ", removal only after streaming" : ""}`, detailJson: { before: { retentionDays: current.retentionDays, pendingRetentionDays: current.pendingRetentionDays ?? null, requireStreamed: current.requireStreamed }, after: { retentionDays: d.next.retentionDays, pendingRetentionDays: d.next.pendingRetentionDays, pendingEffectiveAt: iso(d.next.pendingEffectiveAt), requireStreamed: d.next.requireStreamed }, applied: d.applied } }).catch(() => false);
    }
    return { ok: true, value: { applied: d.applied, view: await view(organizationId) } };
  }

  async function placeHold(organizationId: string, userId: string, input: Record<string, unknown>): Promise<Ok<LegalHoldView> | Fail> {
    const role = await memberRole(organizationId, userId);
    if (role !== "owner" && role !== "admin") return fail("admin_required", 403);
    const c = checkLegalHoldInput(input);
    if (!c.ok) return fail(c.error, 400);
    const row = await db.auditLegalHold.create({ data: { organizationId, createdByUserId: userId, ...c.value } });
    const range = `${c.value.fromDate ? c.value.fromDate.toISOString().slice(0, 10) : "the beginning"} to ${c.value.toDate ? c.value.toDate.toISOString().slice(0, 10) : "now and onwards"}`;
    await deps.audit({ organizationId, kind: "audit.legal_hold_placed", subjectKind: "audit_retention", subjectId: row.id, actorUserId: userId, summary: `Legal hold "${c.value.name}" placed on audit history from ${range}`, detailJson: { holdId: row.id, matter: c.value.matter, fromDate: iso(c.value.fromDate), toDate: iso(c.value.toDate) } }).catch(() => false);
    await deps.dispatch({ organizationId, eventKind: "audit.legal_hold_placed", data: { holdId: row.id, name: c.value.name, matter: c.value.matter, fromDate: iso(c.value.fromDate), toDate: iso(c.value.toDate), placedByUserId: userId } }).catch(() => false);
    return { ok: true, value: holdView(row, now()) };
  }

  async function releaseHold(organizationId: string, userId: string, holdId: string, note: unknown): Promise<Ok<LegalHoldView> | Fail> {
    if ((await memberRole(organizationId, userId)) !== "owner") return fail("owner_required", 403);
    const releaseNote = typeof note === "string" ? note.trim() : "";
    if (!releaseNote) return fail("release_note_required", 400);
    if (releaseNote.length > 1000) return fail("hold_text_too_long", 400);
    const at = now();
    const claimed = await db.auditLegalHold.updateMany({ where: { id: holdId, organizationId, releasedAt: null }, data: { releasedAt: at, releasedByUserId: userId, releaseNote } });
    if (!claimed.count) return fail("hold_not_found", 404);
    const row = await db.auditLegalHold.findUnique({ where: { id: holdId } });
    await deps.audit({ organizationId, kind: "audit.legal_hold_released", subjectKind: "audit_retention", subjectId: holdId, actorUserId: userId, summary: `Legal hold "${row?.name ?? holdId}" released: ${releaseNote}`, detailJson: { holdId, note: releaseNote } }).catch(() => false);
    await deps.dispatch({ organizationId, eventKind: "audit.legal_hold_released", data: { holdId, name: row?.name ?? null, releasedByUserId: userId, note: releaseNote } }).catch(() => false);
    return { ok: true, value: holdView(row, at) };
  }

  /** Re-checks one sealed window against its seal right before removal. */
  async function windowIntact(tx: Db, organizationId: string, seal: any, key: string): Promise<{ ok: boolean; events: number; records: number }> {
    if (sealHash(seal) !== seal.sealHash) return { ok: false, events: 0, records: 0 };
    if (seal.signature && checkSealSignature(seal, key) !== "valid") return { ok: false, events: 0, records: 0 };
    const where = { organizationId, createdAt: { gt: seal.fromCreatedAt, lte: seal.toCreatedAt } };
    const events: SealableEvent[] = await tx.auditEvent.findMany({ where, select: SEALABLE_EVENT_SELECT, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    if (events.length !== seal.eventCount || eventsRoot(events) !== seal.eventsRoot) return { ok: false, events: events.length, records: 0 };
    if (seal.version !== 2) return { ok: true, events: events.length, records: 0 };
    const records: SealableRecord[] = await tx.secureAuditRecord.findMany({ where, select: SEALABLE_RECORD_SELECT, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    if (records.length !== (seal.recordCount ?? 0) || recordsRoot(records) !== seal.recordsRoot) return { ok: false, events: events.length, records: records.length };
    return { ok: true, events: events.length, records: records.length };
  }

  /** Removes history the policy no longer keeps. Called by the hourly seal job. */
  async function run(organizationId: string): Promise<{ purged: number; events: number; records: number; stoppedBy: string }> {
    const at = now();
    const { plan: p, policy } = await plan(organizationId, at);
    const key = deps.signingKey();
    let purged = 0, events = 0, records = 0;
    let stoppedBy: string = p.stoppedBy;
    if (p.purge.length && !key) stoppedBy = "signing_key_required";
    else {
      for (const sequence of p.purge) {
        const seal = await db.auditSeal.findUnique({ where: { organizationId_sequence: { organizationId, sequence } } });
        if (!seal || seal.purgedAt) continue;
        const result = await db.$transaction(async (tx: Db) => {
          const check = await windowIntact(tx, organizationId, seal, key!);
          if (!check.ok) return { ok: false as const };
          const where = { organizationId, createdAt: { gt: seal.fromCreatedAt, lte: seal.toCreatedAt } };
          // The audit tables refuse UPDATE/DELETE unless this transaction says it is an erase (migration 20261208020000).
          if (typeof tx.$executeRaw === "function") await tx.$executeRaw`SELECT set_config('v19.audit_erase', 'on', true)`;
          await tx.auditEvent.deleteMany({ where });
          if (seal.version === 2) await tx.secureAuditRecord.deleteMany({ where });
          const claimed = await tx.auditSeal.updateMany({ where: { id: seal.id, purgedAt: null }, data: { purgedAt: at, purgedEventCount: check.events, purgedRecordCount: check.records, purgeSignature: signPurge(seal.sealHash, at, key!) } });
          if (!claimed.count) throw new Error("purge_conflict");
          return { ok: true as const, events: check.events, records: check.records };
        }, { timeout: PURGE_TX_TIMEOUT_MS }).catch(() => ({ ok: false as const, conflict: true }));
        if (!result.ok) {
          if (!("conflict" in result)) {
            // Never delete a window that no longer matches its seal: that's tampering evidence.
            stoppedBy = "window_altered";
            await deps.dispatch({ organizationId, eventKind: "audit.integrity_failed", data: { failedSeals: [{ sequence, status: "events_changed" }], sealCount: p.purge.length, during: "retention" } }).catch(() => false);
          } else stoppedBy = "conflict";
          break;
        }
        purged++; events += result.events; records += result.records;
      }
    }
    const eff = effectiveRetention(policy, at);
    if (policy.organizationId) {
      await db.auditRetentionPolicy.update({ where: { organizationId }, data: { retentionDays: eff.retentionDays, pendingRetentionDays: eff.pendingRetentionDays, pendingEffectiveAt: eff.pendingEffectiveAt, lastRunAt: at, lastRunPurged: purged, lastRunStoppedBy: stoppedBy } }).catch(() => null);
    }
    if (purged > 0) {
      const summary = `Retention removed ${events} audit events and ${records} workforce records older than ${eff.retentionDays} days (${purged} sealed window${purged === 1 ? "" : "s"}); the seals still verify`;
      await deps.audit({ organizationId, kind: "audit.retention_purged", subjectKind: "audit_retention", subjectId: organizationId, summary, detailJson: { windows: purged, events, records, retentionDays: eff.retentionDays, cutoff: iso(p.cutoff), heldWindows: p.held.length } }).catch(() => false);
      await deps.dispatch({ organizationId, eventKind: "audit.retention_purged", data: { windows: purged, events, records, retentionDays: eff.retentionDays, cutoff: iso(p.cutoff), heldWindows: p.held.length } }).catch(() => false);
    }
    return { purged, events, records, stoppedBy };
  }

  return { view, setPolicy, placeHold, releaseHold, run };
}

export type AuditRetentionService = ReturnType<typeof createAuditRetentionService>;
