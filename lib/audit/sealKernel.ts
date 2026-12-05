/**
 * Tamper-evident audit seal kernel (A11). Pure and deterministic.
 *
 * A seal fingerprints every audit event in a time window (eventsRoot) and links
 * to the previous seal (prevSealHash), so the seals form a hash chain:
 *   sealHash_n = H("axiom-audit-seal-v1", org, n, from, to, count, eventsRoot_n, sealHash_{n-1})
 * Verification recomputes each window from the events that exist now. An edited,
 * deleted or back-dated inserted event changes eventsRoot. Rewriting a seal
 * breaks the chain unless every later seal is rewritten too, which an external
 * copy of the latest sealHash (export, ticket, customer record) will expose.
 * This is tamper EVIDENCE, not tamper prevention.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const GENESIS_HASH = "0".repeat(64);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export interface SealableEvent {
  id: string; kind: string; subjectKind: string; subjectId: string; outcome: string; summary: string;
  actorUserId: string | null; correlationId: string | null; detailJson: unknown; createdAt: Date;
}
/** A workforce/security audit record (SecureAuditRecord): sign-ins, keys, roles, settings, variables. */
export interface SealableRecord {
  id: string; actorUserId: string | null; actorKind: string; action: string; outcome: string; entityRef: string | null;
  correlationId: string; source: string; occurredAt: Date; detail: unknown; errorCode: string | null; createdAt: Date;
}
/** Prisma selects for the fields a seal fingerprints. */
export const SEALABLE_EVENT_SELECT = { id: true, kind: true, subjectKind: true, subjectId: true, outcome: true, summary: true, actorUserId: true, correlationId: true, detailJson: true, createdAt: true } as const;
export const SEALABLE_RECORD_SELECT = { id: true, actorUserId: true, actorKind: true, action: true, outcome: true, entityRef: true, correlationId: true, source: true, occurredAt: true, detail: true, errorCode: true, createdAt: true } as const;

/**
 * Version 1 seals cover audit events only. Version 2 (customer round 18) also covers the workforce
 * audit records, so both halves of the trail are tamper-evident. Old seals keep verifying as version 1.
 */
export interface SealRecord {
  organizationId: string; sequence: number; fromCreatedAt: Date; toCreatedAt: Date;
  eventCount: number; eventsRoot: string; prevSealHash: string; sealHash: string;
  version?: number | null; recordCount?: number | null; recordsRoot?: string | null;
  /** HMAC-SHA256 of sealHash with a key held outside the database (AUDIT_SIGNING_KEY). */
  signature?: string | null; signatureKeyId?: string | null;
  /**
   * Set when retention removed this window's history. The seal stays so the chain keeps verifying;
   * purgeSignature (HMAC with the audit signing key) proves the application did it. Not in sealHash.
   */
  purgedAt?: Date | null; purgeSignature?: string | null; purgedEventCount?: number | null; purgedRecordCount?: number | null;
}

/** Stable JSON: object keys sorted recursively, so equal data always hashes equally. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().filter((k) => obj[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function eventDigest(e: SealableEvent): string {
  return sha(canonicalJson([e.id, e.kind, e.subjectKind, e.subjectId, e.outcome, e.summary, e.actorUserId, e.correlationId, e.detailJson ?? null, e.createdAt.toISOString()]));
}

/** Rolling root over events ordered by (createdAt, id); order is fixed here, not by the caller. */
export function eventsRoot(events: readonly SealableEvent[]): string {
  const ordered = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return ordered.reduce((acc, e) => sha(`${acc}:${eventDigest(e)}`), GENESIS_HASH);
}

export function recordDigest(r: SealableRecord): string {
  return sha(canonicalJson([r.id, r.actorUserId, r.actorKind, r.action, r.outcome, r.entityRef, r.correlationId, r.source, r.occurredAt.toISOString(), r.detail ?? null, r.errorCode, r.createdAt.toISOString()]));
}

/** Rolling root over workforce records ordered by (createdAt, id). */
export function recordsRoot(records: readonly SealableRecord[]): string {
  const ordered = [...records].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return ordered.reduce((acc, r) => sha(`${acc}:${recordDigest(r)}`), GENESIS_HASH);
}

export function sealHash(s: Omit<SealRecord, "sealHash">): string {
  if (s.version === 2) return sha(canonicalJson(["axiom-audit-seal-v2", s.organizationId, s.sequence, s.fromCreatedAt.toISOString(), s.toCreatedAt.toISOString(), s.eventCount, s.eventsRoot, s.recordCount ?? 0, s.recordsRoot ?? GENESIS_HASH, s.prevSealHash]));
  return sha(canonicalJson(["axiom-audit-seal-v1", s.organizationId, s.sequence, s.fromCreatedAt.toISOString(), s.toCreatedAt.toISOString(), s.eventCount, s.eventsRoot, s.prevSealHash]));
}

/** New seals are version 2 when `records` is given (covering both audit stores), version 1 otherwise. */
export function buildSeal(input: { organizationId: string; previous: SealRecord | null; toCreatedAt: Date; events: readonly SealableEvent[]; records?: readonly SealableRecord[]; genesisFrom: Date }): SealRecord {
  const fromCreatedAt = input.previous ? input.previous.toCreatedAt : input.genesisFrom;
  const base = { organizationId: input.organizationId, sequence: (input.previous?.sequence ?? 0) + 1, fromCreatedAt, toCreatedAt: input.toCreatedAt, eventCount: input.events.length, eventsRoot: eventsRoot(input.events), prevSealHash: input.previous?.sealHash ?? GENESIS_HASH };
  const full = input.records ? { ...base, version: 2, recordCount: input.records.length, recordsRoot: recordsRoot(input.records) } : base;
  return { ...full, sealHash: sealHash(full) };
}

export type SealVerdict =
  | { sequence: number; status: "intact" }
  | { sequence: number; status: "events_changed"; expectedCount: number; actualCount: number }
  | { sequence: number; status: "records_changed"; expectedCount: number; actualCount: number }
  | { sequence: number; status: "seal_altered" }
  | { sequence: number; status: "chain_broken" }
  | { sequence: number; status: "signature_invalid" }
  /** History removed under the retention policy; the seal and chain still verify. */
  | { sequence: number; status: "purged" }
  /** Marked purged without a valid purge signature: someone other than V19 deleted this history. */
  | { sequence: number; status: "purge_unverified" };

/** A window counts as intact when its history is unchanged or was removed under retention. */
export const isIntactVerdict = (v: SealVerdict) => v.status === "intact" || v.status === "purged";

/**
 * Verifies seals in sequence order against the events now in each window.
 * `eventsFor(seal)` must return events with fromCreatedAt < createdAt <= toCreatedAt.
 */
export function verifySeals(seals: readonly SealRecord[], eventsFor: (s: SealRecord) => readonly SealableEvent[], recordsFor: (s: SealRecord) => readonly SealableRecord[] = () => []): { intact: boolean; verdicts: SealVerdict[]; latestSealHash: string | null } {
  const ordered = [...seals].sort((a, b) => a.sequence - b.sequence);
  const verdicts: SealVerdict[] = [];
  let prev: SealRecord | null = null;
  for (const s of ordered) {
    const expectedPrev = prev ? prev.sealHash : GENESIS_HASH;
    if (s.sequence !== (prev?.sequence ?? 0) + 1 || s.prevSealHash !== expectedPrev || (prev && s.fromCreatedAt.getTime() !== prev.toCreatedAt.getTime())) verdicts.push({ sequence: s.sequence, status: "chain_broken" });
    else if (sealHash(s) !== s.sealHash) verdicts.push({ sequence: s.sequence, status: "seal_altered" });
    else if (s.purgedAt) {
      // A purged window must stay empty: anything found there now was inserted afterwards.
      const events = eventsFor(s);
      const records = s.version === 2 ? recordsFor(s) : [];
      if (events.length) verdicts.push({ sequence: s.sequence, status: "events_changed", expectedCount: 0, actualCount: events.length });
      else if (records.length) verdicts.push({ sequence: s.sequence, status: "records_changed", expectedCount: 0, actualCount: records.length });
      else verdicts.push({ sequence: s.sequence, status: "purged" });
    }
    else {
      const events = eventsFor(s);
      const records = s.version === 2 ? recordsFor(s) : [];
      if (events.length !== s.eventCount || eventsRoot(events) !== s.eventsRoot) verdicts.push({ sequence: s.sequence, status: "events_changed", expectedCount: s.eventCount, actualCount: events.length });
      else if (s.version === 2 && (records.length !== (s.recordCount ?? 0) || recordsRoot(records) !== s.recordsRoot)) verdicts.push({ sequence: s.sequence, status: "records_changed", expectedCount: s.recordCount ?? 0, actualCount: records.length });
      else verdicts.push({ sequence: s.sequence, status: "intact" });
    }
    prev = s;
  }
  return { intact: verdicts.every(isIntactVerdict), verdicts, latestSealHash: ordered.at(-1)?.sealHash ?? null };
}

/** Events newer than this are left for the next seal, so in-flight writes are not cut off. */
export const SEAL_GRACE_MS = 2 * 60 * 1000;

/**
 * Signing a seal with a key the database never holds means someone who can rewrite the database
 * can't rebuild a valid chain: they would also need the application's signing key.
 */
export function signingKeyId(key: string): string {
  return sha(`axiom-audit-seal-key:${key}`).slice(0, 16);
}

export function signSeal(sealHash: string, key: string): { signature: string; signatureKeyId: string } {
  return { signature: createHmac("sha256", key).update(`axiom-audit-seal-signature-v1:${sealHash}`).digest("hex"), signatureKeyId: signingKeyId(key) };
}

export type SignatureVerdict = "valid" | "invalid" | "unsigned" | "key_unavailable" | "other_key";

export function checkSealSignature(seal: Pick<SealRecord, "sealHash" | "signature" | "signatureKeyId">, key: string | null | undefined): SignatureVerdict {
  if (!seal.signature) return "unsigned";
  if (!key) return "key_unavailable";
  if (seal.signatureKeyId && seal.signatureKeyId !== signingKeyId(key)) return "other_key";
  const expected = Buffer.from(signSeal(seal.sealHash, key).signature, "hex");
  const actual = Buffer.from(seal.signature, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? "valid" : "invalid";
}
