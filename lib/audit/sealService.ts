import "server-only";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { checkPurgeSignature } from "./retentionKernel";
import { SEALABLE_EVENT_SELECT, SEALABLE_RECORD_SELECT, buildSeal, checkSealSignature, SEAL_GRACE_MS, signSeal, verifySeals, type SealableEvent, type SealableRecord, type SealRecord } from "./sealKernel";

/** IO boundary for audit seals (A11). Composes the pure seal kernel with Prisma. */
const EVENT_SELECT = SEALABLE_EVENT_SELECT;
const MAX_EVENTS_PER_SEAL = 50_000;
const GENESIS_FROM = new Date(0);
/** Held only in the application's environment, never in the database. Seals are signed when it is set. */
const signingKey = () => { const k = process.env.AUDIT_SIGNING_KEY?.trim(); return k && k.length >= 32 ? k : null; };

const RECORD_SELECT = SEALABLE_RECORD_SELECT;

async function recordsIn(organizationId: string, from: Date, to: Date): Promise<SealableRecord[]> {
  return prisma.secureAuditRecord.findMany({ where: { organizationId, createdAt: { gt: from, lte: to } }, select: RECORD_SELECT, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: MAX_EVENTS_PER_SEAL + 1 }) as Promise<SealableRecord[]>;
}

async function eventsIn(organizationId: string, from: Date, to: Date): Promise<SealableEvent[]> {
  return prisma.auditEvent.findMany({ where: { organizationId, createdAt: { gt: from, lte: to } }, select: EVENT_SELECT, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: MAX_EVENTS_PER_SEAL + 1 }) as Promise<SealableEvent[]>;
}

/** Seals everything since the last seal, up to now minus a short grace period. No-op if nothing new. */
export async function sealOrganizationAudit(organizationId: string, now = new Date()): Promise<{ ok: true; sealed: SealRecord | null } | { ok: false; error: string }> {
  const previous = await prisma.auditSeal.findFirst({ where: { organizationId }, orderBy: { sequence: "desc" } });
  const to = new Date(now.getTime() - SEAL_GRACE_MS);
  const from = previous?.toCreatedAt ?? GENESIS_FROM;
  if (to.getTime() <= from.getTime()) return { ok: true, sealed: null };
  let events = await eventsIn(organizationId, from, to);
  let records = await recordsIn(organizationId, from, to);
  let upTo = to;
  // Very large backlog: seal in chunks; the next call continues where this one stopped.
  // Cut strictly before the last timestamp so no same-instant entry is split across seals.
  const cuts = [events.length > MAX_EVENTS_PER_SEAL ? events[MAX_EVENTS_PER_SEAL - 1].createdAt.getTime() : null, records.length > MAX_EVENTS_PER_SEAL ? records[MAX_EVENTS_PER_SEAL - 1].createdAt.getTime() : null].filter((c): c is number => c !== null);
  if (cuts.length) {
    upTo = new Date(Math.min(...cuts) - 1);
    events = events.filter((e) => e.createdAt.getTime() <= upTo.getTime());
    records = records.filter((r) => r.createdAt.getTime() <= upTo.getTime());
  }
  if (events.length === 0 && records.length === 0) return { ok: true, sealed: null };
  const seal = buildSeal({ organizationId, previous, toCreatedAt: upTo, events, records, genesisFrom: GENESIS_FROM });
  try {
    const key = signingKey();
    if (key) Object.assign(seal, signSeal(seal.sealHash, key));
    await prisma.auditSeal.create({ data: { ...seal, version: seal.version ?? 1 } });
  } catch {
    // Unique (organizationId, sequence): another sealer won the race. Their seal stands.
    return { ok: false, error: "seal_conflict" };
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "audit.sealed", subjectKind: "audit_seal", subjectId: String(seal.sequence), summary: `Sealed ${seal.eventCount} audit events and ${seal.recordCount ?? 0} workforce records (seal #${seal.sequence})`, detailJson: { sealHash: seal.sealHash, version: seal.version ?? 1 } });
  return { ok: true, sealed: seal };
}

/** Recomputes every seal for the organization. Read-only. */
export async function verifyOrganizationAudit(organizationId: string) {
  const seals = await prisma.auditSeal.findMany({ where: { organizationId }, orderBy: { sequence: "asc" }, take: 10_000 });
  const windows = new Map<number, SealableEvent[]>();
  const recordWindows = new Map<number, SealableRecord[]>();
  for (const s of seals) {
    windows.set(s.sequence, await eventsIn(organizationId, s.fromCreatedAt, s.toCreatedAt));
    if (s.version === 2) recordWindows.set(s.sequence, await recordsIn(organizationId, s.fromCreatedAt, s.toCreatedAt));
  }
  const chain = verifySeals(seals, (s) => windows.get(s.sequence) ?? [], (s) => recordWindows.get(s.sequence) ?? []);
  // A signed seal whose signature no longer matches was rebuilt without the signing key.
  const key = signingKey();
  const signatures = seals.map((s) => ({ sequence: s.sequence, status: checkSealSignature(s, key) }));
  // Once seals are signed, a later unsigned seal means a signature was stripped.
  const firstSigned = signatures.findIndex((s) => s.status !== "unsigned");
  const forged = signatures.filter((s, i) => s.status === "invalid" || (firstSigned >= 0 && i > firstSigned && s.status === "unsigned"));
  // A purged window is only legitimate when V19 signed the purge. Without a signing key nobody can
  // purge, so an unsigned or wrongly signed purge marker means someone else deleted that history.
  const fakePurges = new Set(seals.filter((s) => s.purgedAt && ["invalid", "unsigned"].includes(checkPurgeSignature(s, key))).map((s) => s.sequence));
  const verdicts = chain.verdicts.map((v) => {
    if (v.status === "purged" && fakePurges.has(v.sequence)) return { sequence: v.sequence, status: "purge_unverified" as const };
    if ((v.status === "intact" || v.status === "purged") && forged.some((f) => f.sequence === v.sequence)) return { sequence: v.sequence, status: "signature_invalid" as const };
    return v;
  });
  const result = { ...chain, intact: verdicts.every((v) => v.status === "intact" || v.status === "purged"), verdicts };
  const signedCount = signatures.filter((s) => s.status === "valid").length;
  if (!result.intact) {
    // Tampering evidence must reach people outside Axiom too. Best-effort.
    try { await dispatchWebhookEvent({ organizationId, eventKind: "audit.integrity_failed", data: { failedSeals: result.verdicts.filter((v) => v.status !== "intact" && v.status !== "purged").slice(0, 20), sealCount: seals.length }, fireImmediately: true }); } catch { /* best-effort */ }
  }
  // Seals prove only what they cover. Say plainly how much is not sealed yet. The "audit.sealed"
  // note written right after a seal is itself sealed by the next one, so it doesn't count as a gap.
  const lastSealedTo = seals.at(-1)?.toCreatedAt ?? GENESIS_FROM;
  const unsealedCount = await prisma.auditEvent.count({ where: { organizationId, createdAt: { gt: lastSealedTo }, NOT: { kind: "audit.sealed" } } });
  const unsealedRecordCount = await prisma.secureAuditRecord.count({ where: { organizationId, createdAt: { gt: lastSealedTo } } });
  // A seal deliberately stops two minutes before now, so events from that window (including the
  // activity of sealing and checking itself) always wait for the next seal. Count them separately so
  // they aren't presented as a gap right after "Sealed N events".
  const graceStart = new Date(Math.max(lastSealedTo.getTime(), Date.now() - SEAL_GRACE_MS));
  const recentUnsealedCount = unsealedCount + unsealedRecordCount === 0 ? 0
    : await prisma.auditEvent.count({ where: { organizationId, createdAt: { gt: graceStart }, NOT: { kind: "audit.sealed" } } })
      + await prisma.secureAuditRecord.count({ where: { organizationId, createdAt: { gt: graceStart } } });
  return { ...result, sealCount: seals.length, purgedSealCount: seals.filter((s) => s.purgedAt).length, signedSealCount: signedCount, signingKeyConfigured: key !== null, unsealedCount, unsealedRecordCount, recentUnsealedCount, allSealed: unsealedCount === 0 && unsealedRecordCount === 0, sealedThrough: seals.length ? lastSealedTo.toISOString() : null, checkedAt: new Date().toISOString() };
}
